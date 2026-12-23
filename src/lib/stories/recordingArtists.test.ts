import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ invoke: vi.fn(), session: vi.fn(), api: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: m.invoke }, auth: { getSession: m.session } },
}));
vi.mock("./environment", () => ({ storiesApi: m.api }));
const { recordingArtists } = await import("./recordingArtists");

const mn = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const apple = { artists: ["222"], song: "111", storefront: "us" };
const signal = () => new AbortController().signal;
const row = (n: number, ids: { spotify?: string; deezer?: string }) =>
  ({ id: mn(n), name: "Artist " + n, spotify: ids.spotify ?? null, deezer: ids.deezer ?? null });

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset());
  m.api.mockReturnValue({ environment: "staging" });
  m.session.mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
});

it("asks the relay with the song as Apple Music has it, and answers with credits the reader can check", async () => {
  m.invoke.mockResolvedValue({ data: { artists: [
    row(1, { deezer: "94933462", spotify: "a".repeat(22) }), row(2, { spotify: "b".repeat(22) }), row(3, {}),
  ] } });
  expect(await recordingArtists("NL8RL2622115", apple, signal())).toEqual({
    provider: "deezer", id: "94933462", name: "Artist 1",
    // An artist with no service ID can't be checked by the reader, so is left out.
    others: [{ provider: "spotify", id: "b".repeat(22), name: "Artist 2" }],
  });
  expect(m.invoke).toHaveBeenCalledWith("recording-artists", expect.objectContaining({
    body: { isrc: "NL8RL2622115", environment: "staging", apple: ["222"], song: "111", storefront: "us" },
  }));
  // A found answer is remembered for that API.
  await recordingArtists("NL8RL2622115", apple, signal());
  expect(m.invoke).toHaveBeenCalledTimes(1);
  m.api.mockReturnValue({ environment: "production" });
  await recordingArtists("NL8RL2622115", apple, signal());
  expect(m.invoke).toHaveBeenCalledTimes(2);
});

it("can't say for nobody, an error, a listener who isn't signed in, or a bad code", async () => {
  m.invoke.mockResolvedValue({ data: { artists: [] } });
  expect(await recordingArtists("USVI20000529", apple, signal())).toBeUndefined();
  m.invoke.mockResolvedValue({ data: null, error: new Error("503") });
  expect(await recordingArtists("USVI20000531", apple, signal())).toBeUndefined();
  expect(m.invoke).toHaveBeenCalledTimes(2);
  m.session.mockResolvedValue({ data: { session: null } });
  expect(await recordingArtists("USVI20000530", apple, signal())).toBeUndefined();
  expect(await recordingArtists("nope", apple, signal())).toBeUndefined();
  expect(m.invoke).toHaveBeenCalledTimes(2);
});

it("remembers nobody for half an hour and a failure for a minute, so home does not ask again", async () => {
  vi.useFakeTimers();
  try {
    m.invoke.mockResolvedValue({ data: { artists: [] } });
    await recordingArtists("USVI20000540", apple, signal());
    await recordingArtists("USVI20000540", apple, signal());
    expect(m.invoke).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31 * 60_000);
    await recordingArtists("USVI20000540", apple, signal());
    expect(m.invoke).toHaveBeenCalledTimes(2);
    m.invoke.mockResolvedValue({ data: null, error: new Error("503") });
    await recordingArtists("USVI20000541", apple, signal());
    await recordingArtists("USVI20000541", apple, signal());
    expect(m.invoke).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(61_000);
    await recordingArtists("USVI20000541", apple, signal());
    expect(m.invoke).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

it("scopes credits and misses to the exact catalog song and ordered Apple IDs", async () => {
  const track = "USRC17500581";
  const first = row(1, { deezer: "3529", spotify: "a".repeat(22) });
  m.invoke.mockResolvedValueOnce({ data: { artists: [] } })
    .mockResolvedValueOnce({ data: { artists: [first] } })
    .mockResolvedValueOnce({ data: { artists: [row(2, { spotify: "b".repeat(22) })] } });
  expect(await recordingArtists(track, apple, signal())).toBeUndefined();
  const different = { ...apple, artists: ["333"] };
  expect(await recordingArtists(track, different, signal())).toMatchObject({ soloSpotifyId: first.spotify });
  expect(await recordingArtists(track, { ...different, song: "444" }, signal())).toMatchObject({ id: "b".repeat(22) });
  expect(m.invoke).toHaveBeenCalledTimes(3);
});

it("keeps Browse lookups read-only and separate from a later play", async () => {
  const isrc = "USABC1234999";
  m.invoke.mockResolvedValue({ data: { artists: [row(1, { spotify: "a".repeat(22) })] } });
  const signal1 = signal();
  await recordingArtists(isrc, { artists: apple.artists, storefront: "us" }, signal1);
  expect(m.invoke.mock.calls[0][1].body).not.toHaveProperty("song");
  await recordingArtists(isrc, apple, signal1);
  expect(m.invoke.mock.calls[1][1].body).toHaveProperty("song", apple.song);
});
