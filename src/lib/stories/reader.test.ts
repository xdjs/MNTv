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
});
