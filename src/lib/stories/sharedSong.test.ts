import { afterEach, expect, it, vi } from "vitest";
import { namesSong, readStories, type StoryRequest } from "./reader";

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

it("calls a story together only for artists on this song, named exactly, whichever kind of story it is", async () => {
  const future = artist(4, "Future");
  const offSong = story("Metro and 21 Savage made a tape", { linked: true });
  const word = story("Kygo sees the future of trap differently");
  const named = story("Kygo flew Future to Bergen");
  const tip = story("Future fans should hear Kygo", { kind: "discovery" });
  const own = story("Future bought a studio");
  serve({
    [uuid(1)]: feed(uuid(1), [offSong, word, named]),
    [uuid(4)]: feed(uuid(4), [own, tip]),
  }, [kygo, future]);
  const result = await readStories({ ...request, others: [{ provider: "spotify", id: sp(4), name: "Future" }] }, signal);
  expect(result.stories.map(s => [s.headline, s.together ? "together" : s.about])).toEqual([
    ["Kygo flew Future to Bergen", "together"],
    ["Future fans should hear Kygo", "together"],
    ["Metro and 21 Savage made a tape", "Kygo"],
    ["Future bought a studio", "Future"],
    ["Kygo sees the future of trap differently", "Kygo"],
  ]);
});

it("keeps the first artist's own stories in the turns when the song has its own stories", async () => {
  const song = story("The song was cut live", { kind: "track" });
  const k1 = story("Kygo learned piano at six"), a1 = story("Ava Max cut her own hair");
  serve({
    [uuid(1)]: { status: "ok", artistId: uuid(1), generating: false, stories: { track: [song], album: [], artist: [k1] } },
    [uuid(2)]: feed(uuid(2), [a1]),
  });
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.stories.map(s => s.headline)).toEqual([song.headline, k1.headline, a1.headline]);
});

it("treats another artist's unreadable feed as unknown: no research is owed for it", async () => {
  const k1 = story("Kygo learned piano at six");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const name = new URL(url).searchParams.get("name");
    if (name) return Response.json({ artists: [kygo, ava].filter(a => name === "spotify:artist:" + a.spotify) });
    return url.includes(uuid(2)) ? new Response(null, { status: 500 }) : Response.json(feed(uuid(1), [k1]));
  }));
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.shared?.uncovered).toEqual([]);
  expect(result.stories.map(s => s.headline)).toEqual([k1.headline]);
});

it("puts stories that name the song being played first, from any of its artists", async () => {
  const k1 = story("Kygo learned piano at six");
  const kSong = story("Kygo cut “Before You Know It” in one night");
  const aSong = story("Ava Max rewrote a verse", { text: "She changed Before You Know It the week it came out." });
  const lower = story("Ava Max said she saw it coming before you know it");
  serve({ [uuid(1)]: feed(uuid(1), [k1, kSong]), [uuid(2)]: feed(uuid(2), [lower, aSong]) });
  const result = await readStories({ ...request, track: "Before You Know It (feat. Ava Max)", others: request.others!.slice(0, 1) }, signal);
  expect(result.stories.map(s => [s.headline, s.song ? "song" : s.about])).toEqual([
    [kSong.headline, "song"], [aSong.headline, "song"], [k1.headline, "Kygo"], [lower.headline, "Ava Max"],
  ]);
});

it("keeps every artist's stories labelled when the song has its own story", async () => {
  const song = story("They cut it live", { kind: "track" });
  const k1 = story("Kygo learned piano at six"), k2 = story("Kygo signed unheard");
  const made = story("Kygo wrote a chorus with Ava Max");
  const a1 = story("Ava Max cut her own hair");
  serve({
    [uuid(1)]: { status: "ok", artistId: uuid(1), generating: false, stories: { track: [song], album: [], artist: [k1, made, k2] } },
    [uuid(2)]: feed(uuid(2), [a1]),
  });
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.stories.map(s => [s.headline, s.song ? "song" : s.together ? "together" : s.about])).toEqual([
    [song.headline, "song"], [made.headline, "together"],
    [k1.headline, "Kygo"], [a1.headline, "Ava Max"], [k2.headline, "Kygo"],
  ]);
});

it("names a song only when a story really does", () => {
  const says = (text: string, title: string, artists: string[] = []) => namesSong(text, title, artists);
  // More than one word, capitals as written, or anything in quotation marks.
  expect(says("Kygo cut Remind Me to Forget in a day", "Remind Me to Forget")).toBe(true);
  expect(says("Marshmello wrote “Alone” after moving", "Alone")).toBe(true);
  expect(says("Billie recorded 'bad guy' at home", "bad guy")).toBe(true);
  expect(says("Fleetwood Mac played “Don’t Stop” twice", "Don't Stop")).toBe(true);
  // A one-word or lowercase title is an ordinary word unless it is quoted.
  expect(says("He was happier after leaving the label", "happier")).toBe(false);
  expect(says("Stay tuned, the band said", "Stay")).toBe(false);
  expect(says("One night in Bergen he wrote it", "One")).toBe(false);
  expect(says("she is a bad guy in the video", "bad guy")).toBe(false);
  expect(says("Kygo will remind me to forget it", "Remind Me to Forget")).toBe(false);
  // A song named after its artist names nothing.
  expect(says("Kygo learned piano at six", "Kygo", ["Kygo"])).toBe(false);
  expect(says("They played “Kygo” last", "Kygo", ["Kygo"])).toBe(false);
});

it("never leads with a recommendation as the song's story", async () => {
  const tip = story("Fans of “Before You Know It” should hear Sigala", { kind: "discovery" });
  const a1 = story("Ava Max cut her own hair");
  const k1 = story("Kygo learned piano at six");
  serve({ [uuid(1)]: feed(uuid(1), [k1]), [uuid(2)]: feed(uuid(2), [a1, tip]) });
  const result = await readStories({ ...request, others: request.others!.slice(0, 1) }, signal);
  expect(result.stories.some(s => s.song)).toBe(false);
});
