import { afterEach, expect, it, vi } from "vitest";
import { switchStoriesEnvironment } from "./environment";
import { isStoryReview, readStories, type StoryRequest } from "./reader";

vi.mock("./buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));

const staging = "https://musicnerd-api-staging.vercel.app";
const production = "https://api.musicnerd.net";
// The same Spotify artist has a different Music Nerd ID on each API.
const ids = { [staging]: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", [production]: "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb" };
const spotify = "a".repeat(22);
const request: StoryRequest = { credit: { provider: "spotify", name: "The Band", id: spotify }, track: "Song" };
const signal = new AbortController().signal;

function feed(origin: string, stories: unknown[] = []) {
  return Response.json({ status: "ok", artistId: ids[origin], generating: false, stories: { track: [], album: [], artist: stories } });
}
function story(origin: string) {
  return { id: ids[origin], kind: "artist", headline: origin, text: "Body", source: { url: origin + "/article" } };
}
function serve(answer: (origin: string) => Response | Promise<Response> = origin => feed(origin, [story(origin)])) {
  const fetch = vi.fn(async (url: string, _options: RequestInit) => {
    const { origin, pathname } = new URL(url);
    return pathname === "/api/artists"
      ? Response.json({ artists: [{ id: ids[origin], name: "The Band", spotify, isExternalOnly: false }] })
      : answer(origin);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  switchStoriesEnvironment("staging");
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("runs the internal build's reader in the app only", () => {
  expect(isStoryReview("localhost", "local", "internal")).toBe(true);
  expect(isStoryReview("mntv.musicnerd.net", "production", "internal")).toBe(false);
});

it("resolves the artist again on the chosen API and keeps the links from that read", async () => {
  const fetch = serve();
  expect((await readStories(request, signal)).stories[0].source.url).toBe(staging + "/article");
  switchStoriesEnvironment("production");
  fetch.mockClear();
  const next = await readStories(request, signal);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    production + "/api/artists?name=spotify%3Aartist%3A" + spotify + "&readOnly=true",
    production + "/api/artist/" + ids[production] + "/stories?track=Song",
  ]);
  expect(next.stories.map(row => row.source.url)).toEqual([production + "/article"]);
});

it("drops a slow staging response that arrives after the switch to production", async () => {
  let arrive!: (response: Response) => void;
  const fetch = serve(() => new Promise(resolve => { arrive = resolve; }));
  const reading = readStories(request, signal);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  switchStoriesEnvironment("production");
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  arrive(feed(staging, [story(staging)]));
  await expect(reading).rejects.toMatchObject({ name: "AbortError" });
});

it("cannot refresh a staging gap after the switch", async () => {
  const fetch = serve(origin => feed(origin));
  const { gap } = await readStories(request, signal);
  switchStoriesEnvironment("production");
  fetch.mockClear();
  await expect(gap!.refresh(signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).not.toHaveBeenCalled();
});
