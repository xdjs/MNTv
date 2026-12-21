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
  expect(await recordingArtists("USVI20000529", apple, signal())).toBeUndefined();
  // Neither is remembered: the next play asks again.
  expect(m.invoke).toHaveBeenCalledTimes(2);
  m.session.mockResolvedValue({ data: { session: null } });
  expect(await recordingArtists("USVI20000530", apple, signal())).toBeUndefined();
  expect(await recordingArtists("nope", apple, signal())).toBeUndefined();
  expect(m.invoke).toHaveBeenCalledTimes(2);
});
