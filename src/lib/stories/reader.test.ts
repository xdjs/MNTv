import { afterEach, describe, expect, it, vi } from "vitest";
import { storyStatus } from "./storyStatus";
import { isStoryReview, readArtistUpdates, readStories, storySource, type StoryRequest } from "./reader";

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const spotify = "a".repeat(22);
const artist = { id, name: "The Band", spotify, isExternalOnly: false };
const request: StoryRequest = {
  credit: { provider: "spotify", name: artist.name, id: spotify },
  track: "Song & Dance", album: "A/B",
};
const source = { url: "https://example.org/artist.pdf", title: "Original interview" };
const story = { id, kind: "artist", headline: "Headline", text: "Story body", source, imageUrl: null };
const support = { ...story, kind: "support", source: null, cta: { label: "Support", url: "https://shop.example" } };
const signal = new AbortController().signal;
const root = "https://musicnerd-api-staging.vercel.app";

function serve(groups: Record<string, unknown[]> = {}, artists: unknown[] = [artist], artistId = id) {
  const fn = vi.fn()
    .mockResolvedValueOnce(Response.json({ artists }))
    .mockResolvedValueOnce(Response.json({ status: "ok", artistId, generating: false, support,
      stories: { track: [], album: [], artist: [], ...groups } }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("public Stories reader", () => {
  it("keeps production and normal development isolated", () => {
    expect(isStoryReview("staging.mntv.musicnerd.net", "staging", "production")).toBe(true);
    expect(isStoryReview("mntv-pr.vercel.app", "preview", "production")).toBe(true);
    expect(isStoryReview("mntv.vercel.app", "production", "production")).toBe(false);
    expect(isStoryReview("mntv.musicnerd.net", "preview", "staging")).toBe(false);
    expect(isStoryReview("localhost", "local", "development")).toBe(false);
    expect(isStoryReview("127.0.0.1", "local", "staging")).toBe(true);
  });
  it("uses exact read-only IDs, current grouped GET, no auth or redirects, and no support story", async () => {
    const fetch = serve({ artist: [story, story, support] });
    const feed = await readStories(request, signal);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      root + "/api/artists?name=spotify%3Aartist%3A" + spotify + "&readOnly=true",
      root + "/api/artist/" + id + "/stories?track=Song+%26+Dance&album=A%2FB",
    ]);
    for (const [, options] of fetch.mock.calls) {
      expect(options).toEqual({
        credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal,
      });
    }
    expect(feed.stories).toHaveLength(1);
    expect(feed.stories[0]).toMatchObject({ headline: story.headline, text: story.text, source });
    const mapped = storySource(feed.stories[0]);
    expect(mapped.url).toBe(source.url);
    expect(mapped).not.toHaveProperty("curated");
    expect(mapped).not.toHaveProperty("verified");
  });

  it.each(["track", "album", "artist"] as const)("uses the first readable level, %s", async kind => {
    const unsafe = { ...story, kind: "track", source: { url: "javascript:alert(1)" } };
    const row = { ...story, kind, imageUrl: "data:text/html,invalid" };
    serve({ track: [unsafe], artist: [story], [kind]: [unsafe, row] });
    const { stories } = await readStories(request, signal);
    expect(stories.map(s => s.kind)).toEqual([kind]);
    expect(stories[0].imageUrl).toBeUndefined();
  });

  it("says the artist is missing, not the recording, when Music Nerd has no such artist", async () => {
    serve({}, []);
    const feed = await readStories(request, signal);
    expect(feed).toEqual({ stories: [], generating: false, missing: true });
    expect(storyStatus(feed)).toBe("This artist isn’t on Music Nerd yet");
    expect(storyStatus({ stories: [], generating: false, unmatched: true })).toBe("Couldn’t identify this recording");
  });
  it("does not invent a story on empty or CTA-only responses", async () => {
    serve({ artist: [{ ...support, source }, support, null, { ...story, text: " " }] });
    expect((await readStories(request, signal)).stories).toEqual([]);
  });

  it("keeps artist reads unscoped and does not mix discoveries into artist facts", async () => {
    const get = serve({ artist: [{ ...story, kind: "discovery" }, story], album: [{ ...story, kind: "album" }] });
    const results = await readArtistUpdates(artist.name, artist.spotify, false, signal);
    expect(get.mock.calls[1][0]).toEqual(root + "/api/artist/" + id + "/stories");
    expect(results).toMatchObject([{ artistId: spotify, headline: story.headline, body: story.text }]);
  });

  it.each([
    [], [artist, { ...artist, id: id.replace(/a/g, "b") }], [{ ...artist, id: null }],
    [{ ...artist, isExternalOnly: true }], [{ ...artist, name: "Namesake" }],
    [{ ...artist, spotify: "b".repeat(22) }],
  ].map(artists => ({ artists })))("withholds an uncertain artist ($artists)", async ({ artists }) => {
    const fetch = serve({ artist: [story] }, artists);
    expect((await readStories(request, signal)).stories).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched responses and never falls back to a legacy reader", async () => {
    serve({ artist: [story] }, [artist], id.replace(/a/g, "c"));
    await expect(readStories(request, signal)).rejects.toThrow("Unexpected Stories artist");
  });

  it("resolves a reviewed Apple credit through a Deezer URL, never a bare Apple number", async () => {
    const fetch = serve({ artist: [story] }, [{ ...artist, name: "Bio Ritmo", deezer: "416544" }]);
    expect(await readArtistUpdates("Bio Ritmo", "416544", true, signal)).toEqual([]);
    expect(await readArtistUpdates("Bio Ritmo", "5970024", true, signal)).toHaveLength(1);
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get("name")).toBe("https://www.deezer.com/artist/416544");
  });

  it("drops invalid titles before looking for artist stories", async () => {
    const fetch = serve({ artist: [story] });
    expect((await readStories({ ...request, track: "x".repeat(201), album: "a\0b" }, signal)).stories).toHaveLength(1);
    expect(fetch.mock.calls[1][0]).toEqual(root + "/api/artist/" + id + "/stories");
  });

  it("labels a story researched for the song that never names it as the album's, after the song's own", async () => {
    const t = (n: number, headline: string) => ({ ...story, kind: "track", id: `cccccccc-0000-4000-8000-00000000000${n}`, headline });
    const ofAlbum = t(1, "The Band recorded the album in Nashville");
    // Another service's spelling of the title still names the song.
    const ofSong = t(2, "The Band wrote Song and Dance on two dollars");
    const plain = { ...story, id: "cccccccc-0000-4000-8000-000000000003", headline: "The Band toured Europe" };
    serve({ track: [ofAlbum, ofSong], artist: [plain] });
    const feed = await readStories(request, signal);
    expect(feed.stories.map(s => [s.headline, !!s.song, !!s.ofAlbum])).toEqual([
      [ofSong.headline, true, false],
      [ofAlbum.headline, true, true],
      [plain.headline, false, false],
    ]);
  });

  it("labels a story as the song's when it names the song without its leading article", async () => {
    const t = (n: number, headline: string) => ({ ...story, kind: "track", id: `dddddddd-0000-4000-8000-00000000000${n}`, headline });
    // Seen on an iPhone against staging (2026-12-21): "The Wall Street Shuffle" written as "Wall Street Shuffle".
    const ofSong = t(1, "The Band passed on writing lyrics for \u201cWall Street Shuffle\u201d");
    const ofAlbum = t(2, "The Band recorded the album in Nashville");
    serve({ track: [ofSong, ofAlbum] });
    const feed = await readStories({ ...request, track: "The Wall Street Shuffle" }, signal);
    expect(feed.stories.map(s => [s.headline, !!s.ofAlbum])).toEqual([[ofSong.headline, false], [ofAlbum.headline, true]]);
    // A one-word remainder is too ordinary to trust: "The End" is not named by "the end of the tour".
    const tour = t(3, "The Band fell out before the tour's end");
    serve({ track: [tour] });
    expect((await readStories({ ...request, track: "The End" }, signal)).stories.map(s => !!s.ofAlbum)).toEqual([true]);
  });

  it("shows an artist's stories that name the song being played first, and never guesses from a short or lowercase match", async () => {
    const plain = { ...story, id: "bbbbbbbb-0000-4000-8000-000000000001", headline: "The Band toured Europe" };
    const about = { ...story, id: "bbbbbbbb-0000-4000-8000-000000000002", headline: "The Band wrote Song & Dance on a ferry" };
    serve({ artist: [plain, about] });
    const feed = await readStories(request, signal);
    expect(feed.stories.map(s => [s.headline, !!s.song])).toEqual([[about.headline, true], [plain.headline, false]]);
    serve({ artist: [plain, { ...about, headline: "The Band can song & dance all night" }] });
    expect((await readStories(request, signal)).stories.every(s => !s.song)).toBe(true);
    serve({ artist: [plain, { ...about, headline: "The Band sang Up" }] });
    expect((await readStories({ ...request, track: "Up" }, signal)).stories.every(s => !s.song)).toBe(true);
  });

  it("leads with the song's own stories and follows them with the artist's, and owes a song nothing once it has one", async () => {
    const own = { ...story, id: "bbbbbbbb-0000-4000-8000-000000000003", headline: "The Band toured Europe" };
    const song = { ...story, id: "bbbbbbbb-0000-4000-8000-000000000004", kind: "track", headline: "They cut it live" };
    serve({ track: [song], artist: [own] });
    const feed = await readStories(request, signal);
    expect(feed.stories.map(s => [s.headline, !!s.song])).toEqual([[song.headline, true], [own.headline, false]]);
    expect(feed.songGap).toBeUndefined();
  });

  it("says a song is owed its own stories when the artist has stories and the song has none", async () => {
    const own = { ...story, id: "bbbbbbbb-0000-4000-8000-000000000005", headline: "The Band toured Europe" };
    serve({ artist: [own] });
    const song = "t".repeat(22);
    const feed = await readStories({ ...request, song }, signal);
    expect(feed.songGap).toMatchObject({ artistId: id, title: "Song & Dance", song });
    expect(feed.gap).toBeUndefined();
    // Without the song on Spotify there is nothing to check a title against: nothing is asked.
    serve({ artist: [own] });
    expect((await readStories(request, signal)).songGap).toBeUndefined();
    // No song is asked about without one, and an artist with nothing is researched first.
    serve({ artist: [own] });
    expect((await readStories({ credit: request.credit, song }, signal)).songGap).toBeUndefined();
    serve({ artist: [] });
    const empty = await readStories({ ...request, song }, signal);
    expect(empty.songGap).toBeUndefined();
    expect(empty.gap).toBeDefined();
  });
});

it("keeps concurrent Browse failures separate and respects an explicit retry time", async () => {
  vi.useFakeTimers();
  try {
    const credits = ["D", "E", "F"].map(name => ({provider: "spotify" as const, name, id: name.repeat(22)}));
    const lookup = vi.fn(async () => Response.json({}, { status: 503, headers: { "Retry-After": "95" } }));
    vi.stubGlobal("fetch", lookup);
    const browse = () => Promise.all(credits.map(credit => readStories({credit}, signal)));
    expect((await browse()).every(feed => feed.lookupUnavailable)).toBe(true);
    vi.advanceTimersByTime(65000);
    await browse();
    expect(lookup).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(31000);
    await browse();
    expect(lookup).toHaveBeenCalledTimes(6);
  } finally { vi.useRealTimers(); }
});

it.each([503,429])("handles unavailable artist lookup (%s) separately from a missing artist and pauses just this ID", async status => {
  vi.useFakeTimers();
  try {
    const failed = { provider: "spotify" as const, name: "Band", id: String(status).padStart(22,"q") };
    const retry = { ...artist, name: failed.name, spotify: failed.id };
    const search = vi.fn().mockResolvedValueOnce(Response.json({error:"Artist search is unavailable"}, {status}))
      .mockResolvedValueOnce(Response.json({artists:[]}))
      .mockResolvedValueOnce(Response.json({artists:[retry]}))
      .mockResolvedValueOnce(Response.json({ status:"ok",artistId:id,generating:false,stories:{track:[],album:[],artist:[story]} }));
    vi.stubGlobal("fetch",search);
    const feed = await readStories({credit:failed,track:request.track},signal);
    expect(storyStatus(feed)).toBe("Artist lookup temporarily unavailable");
    expect(feed).not.toHaveProperty("missing");
    expect(feed).not.toHaveProperty("gap");
    await expect(readArtistUpdates(failed.name,failed.id,false,signal)).rejects.toThrow();
    expect(search).toHaveBeenCalledTimes(1);
    expect(await readStories(request,signal)).toMatchObject({ missing:true });
    vi.advanceTimersByTime(61000);
    expect((await readStories({credit:failed},signal)).stories).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});
