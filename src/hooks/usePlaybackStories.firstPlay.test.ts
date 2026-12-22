import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlaybackStories } from "./usePlaybackStories";
import { stagingTracks } from "@/lib/stories/stagingCatalog";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth, functions: auth } }));
vi.mock("@/lib/stories/reader", async load => ({
  ...await load<typeof import("@/lib/stories/reader")>(), STAGING_STORIES: true, SHARED_STORIES: true,
}));

const artistId = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const track = stagingTracks(true)[3];
const token = async () => null;
const artist = { name: track.artist, id: artistId, spotify: track.credit.id, isExternalOnly: false };
const listing = { artists: [artist] };
const empty = { status: "ok", artistId, generating: false, stories: { artist: [], album: [], track: [] } };
const story = { id: artistId, kind: "artist", headline: "A headline", text: "A story", source: { url: "https://example.org/s" } };
const tick = (ms = 1) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function setup(on = true, signedIn = true) {
  vi.useFakeTimers();
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", String(on));
  auth.getSession.mockResolvedValue({ data: { session: signedIn ? { user: { id: "listener" } } : null } });
  auth.invoke.mockResolvedValue({ data: { outcome: "queued" } });
  const fetch = vi.fn(async (url: string) => Response.json(url.includes("/api/artists?") ? listing : empty));
  vi.stubGlobal("fetch", fetch);
  const hook = renderHook((playing: boolean) => usePlaybackStories(track.uri, track, token, playing), {
    initialProps: false, reactStrictMode: true,
  });
  return { ...hook, fetch };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("waits for actual listening, sends the UUID alone and picks up a saved card without reloading", async () => {
  const { result, rerender, fetch } = setup();
  await tick();
  expect(auth.getSession).not.toHaveBeenCalled();
  expect(result.current.status).toBe("");
  rerender(true);
  await tick();
  expect(result.current.generating).toBe(true);
  expect(result.current.status).toBe("MusicNerd is researching");
  expect(auth.invoke).toHaveBeenCalledExactlyOnceWith("artist-coverage", { body: { artistId, environment: "staging" }, signal: expect.any(AbortSignal) });
  fetch.mockResolvedValueOnce(Response.json({ ...empty, stories: { ...empty.stories, artist: [story] } }));
  await tick(5001);
  expect(result.current.nuggets[0].id).toBe("stories:" + story.id);
  expect(result.current.sources.get(artistId)?.url).toBe(story.source.url);
  expect(result.current.generating).toBe(false);
  expect(auth.invoke).toHaveBeenCalledTimes(1);
});

it.each([[false, true], [true, false]])("disallows inactive or unauthenticated research (%s, %s)", async (flag, signedIn) => {
  const { rerender } = setup(flag, signedIn);
  rerender(true);
  await tick();
  expect(auth.invoke).not.toHaveBeenCalled();
});

it("cancels a slow session lookup when the page is hidden", async () => {
  const { rerender } = setup();
  let finish!: (session: unknown) => void;
  auth.getSession.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  rerender(true);
  await tick();
  expect(auth.getSession).toHaveBeenCalledTimes(1);
  act(() => window.dispatchEvent(new Event("pagehide")));
  finish({ data: { session: { user: { id: "late" } } } });
  await tick();
  expect(auth.invoke).not.toHaveBeenCalled();
});

it("never submits on a failed read or unverified artist", async () => {
  const { fetch, rerender, result } = setup();
  fetch.mockResolvedValueOnce(Response.json({ artists: [] }));
  rerender(true);
  await tick();
  expect(result.current.nuggets).toHaveLength(0);
  expect(auth.invoke).not.toHaveBeenCalled();
  rerender(false);
  await tick();
  fetch.mockResolvedValueOnce(Response.json(listing)).mockResolvedValueOnce(new Response("", { status: 500 }));
  rerender(true);
  await tick();
  expect(result.current.error).toBe("Stories unavailable");
  expect(auth.invoke).not.toHaveBeenCalled();
});

it("distinguishes starting, waiting and failure and keeps the error visible after pausing", async () => {
  const { result, rerender } = setup();
  let finish!: (value: unknown) => void;
  auth.invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  rerender(true);
  await tick();
  expect(result.current.status).toBe("Starting research");
  finish({ error: new Error("Not authorized") });
  await tick();
  expect(result.current.status).toBe("Couldn’t start research");
  rerender(false);
  await tick();
  expect(result.current.status).toBe("Couldn’t start research");
  expect(auth.invoke).toHaveBeenCalledTimes(1);
});

it("continues through an immediate pause and never asks the listener to start a second time", async () => {
  const { result, rerender, fetch } = setup();
  let finish!: (value: unknown) => void;
  auth.invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  rerender(true);
  await tick();
  expect(result.current.status).toBe("Starting research");
  rerender(false);
  await tick();
  expect(result.current.status).toBe("Starting research");
  finish({ data: { outcome: "queued" } });
  await tick();
  expect(result.current.status).toBe("MusicNerd is researching");
  fetch.mockResolvedValueOnce(Response.json(empty));
  await tick(5001);
  expect(result.current.status).toBe("No verified story found");
  rerender(true);
  await tick();
  expect(result.current.status).toBe("No verified story found");
  expect(auth.invoke).toHaveBeenCalledTimes(1);
});

it("shows the disabled state under the cover without simulating research", async () => {
  const { result, rerender } = setup();
  auth.invoke.mockResolvedValueOnce({ data: { outcome: "disabled" } });
  rerender(true);
  await tick();
  expect(result.current.status).toBe("Research is off for this artist");
  expect(result.current.researching).toBe(false);
});

it("discards a late read when a non-song replaces a paused song before its first play", async () => {
  vi.useFakeTimers();
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", "true");
  let release!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(listing)).mockReturnValueOnce(pending);
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook((available: boolean) =>
    usePlaybackStories(track.uri, available ? track : null, token, false), { initialProps: true });
  await tick();
  expect(fetch).toHaveBeenCalledTimes(2);
  rerender(false);
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  release(Response.json({ ...empty, stories: { ...empty.stories, artist: [story] } }));
  await tick();
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.sources.size).toBe(0);
  expect(auth.invoke).not.toHaveBeenCalled();
});
