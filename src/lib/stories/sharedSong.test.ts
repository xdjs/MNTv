import { afterEach, expect, it, vi } from "vitest";
import { readStories, type StoryRequest } from "./reader";

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const sp = (n: number) => String(n).repeat(22);
const artist = (n: number, name: string) => ({ id: uuid(n), name, spotify: sp(n), isExternalOnly: false });
const kygo = artist(1, "Kygo"), ava = artist(2, "Ava Max"), guest = artist(3, "Guest");
const source = { url: "https://example.org/page", title: "Interview" };
let next = 0;
const story = (headline: string, extra: object = {}) => ({
  id: `bbbbbbbb-0000-4000-8000-${String(++next).padStart(12, "0")}`, kind: "artist", headline, text: "Body.",
  source, imageUrl: null, ...extra,
});
const feed = (artistId: string, rows: unknown[], generating = false) =>
  ({ status: "ok", artistId, generating, stories: { track: [], album: [], artist: rows } });
const request: StoryRequest = {
  credit: { provider: "spotify", id: sp(1), name: "Kygo" }, track: "Before You Know It",
  others: [{ provider: "spotify", id: sp(2), name: "Ava Max" }, { provider: "spotify", id: sp(3), name: "Guest" }],
  song: "t".repeat(22),
};
const signal = new AbortController().signal;

function serve(feeds: Record<string, unknown>, known = [kygo, ava, guest]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const name = new URL(url).searchParams.get("name");
    if (name) return Response.json({ artists: known.filter(a => name === "spotify:artist:" + a.spotify) });
    const id = /\/api\/artist\/([^/]+)\/stories/.exec(url)?.[1] ?? "";
    return Response.json(feeds[id] ?? feed(id, []));
  }));
}
afterEach(() => vi.unstubAllGlobals());

it("leads with stories about the artists together, then lets each artist's own stories take turns", async () => {
  const made = story("Kygo wrote it with Ava Max in a day");
  const k1 = story("Kygo learned piano at six"), k2 = story("Kygo signed unheard");
  const a1 = story("Ava Max cut her own hair");
  const linked = { ...made, linked: true };
  serve({
    [uuid(1)]: feed(uuid(1), [k1, made, k2]),
    [uuid(2)]: feed(uuid(2), [linked, a1]),
    [uuid(3)]: feed(uuid(3), []),
  });
  const result = await readStories(request, signal);
  expect(result.stories.map(s => [s.headline, s.together ? "together" : s.about])).toEqual([
    ["Kygo wrote it with Ava Max in a day", "together"],
    ["Kygo learned piano at six", "Kygo"],
    ["Ava Max cut her own hair", "Ava Max"],
    ["Kygo signed unheard", "Kygo"],
  ]);
  // Told once, though it is in both feeds. Guest has nothing of their own: research is owed.
  expect(result.shared).toMatchObject({ song: request.song, artistId: uuid(1), uncovered: [uuid(3)] });
  expect(result.gap).toBeUndefined();
});

it("counts a linked story as the other artist's research, never this artist's coverage", async () => {
  const made = story("Kygo wrote it with Ava Max in a day");
  serve({ [uuid(1)]: feed(uuid(1), [made]), [uuid(2)]: feed(uuid(2), [{ ...made, linked: true }]) });
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.shared?.uncovered).toEqual([uuid(2)]);
  expect(result.stories).toHaveLength(1);
});

it("keeps the song's own stories first and shows the others while the first artist has none", async () => {
  const a1 = story("Ava Max cut her own hair");
  serve({
    [uuid(1)]: { ...feed(uuid(1), []), generating: false },
    [uuid(2)]: feed(uuid(2), [a1], true),
  });
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.stories.map(s => s.headline)).toEqual(["Ava Max cut her own hair"]);
  // The first artist's own job is separate from the feed's flag, which covers everyone.
  expect(result.gap).toMatchObject({ artistId: uuid(1), generating: false });
  expect(result.generating).toBe(true);
});

it("reads one artist's feed exactly as before when nobody else on the song is on Music Nerd", async () => {
  const k1 = story("Kygo learned piano at six");
  serve({ [uuid(1)]: feed(uuid(1), [k1]) }, [kygo]);
  const result = await readStories(request, signal);
  expect(result.shared).toBeUndefined();
  expect(result.stories).toEqual([expect.objectContaining({ headline: k1.headline })]);
  expect(result.stories[0]).not.toHaveProperty("about");
});
