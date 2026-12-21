import { isStoryCoverageGap } from "../../../supabase/functions/_shared/isStoryCoverageGap";
import { z } from "zod";
import { isSafeUrl } from "@/lib/urlSafety";
import { PUBLIC_BUILD } from "./buildKind";
import { storiesApi, type StoriesApi } from "./environment";
import { appleArtists } from "./stagingCatalog";
import { untilSwitched } from "./untilSwitched";
import type { ArtistUpdate } from "@/hooks/useArtistUpdates";

// Vercel preview and custom staging both use Vite's production mode.
// Production and ordinary local builds retain their current behavior.
// The internal iPhone build serves the app from capacitor://localhost.
export function isStoryReview(host: string, target: string, mode: string) {
  if (host === "staging.mntv.musicnerd.net") return true;
  if (host.endsWith(".vercel.app")) return target === "staging" || target === "preview";
  return (mode === "staging" || mode === "internal") && ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

// The public build compiles this reader, its hosts and its screens out.
export const STAGING_STORIES = !PUBLIC_BUILD && isStoryReview(
  globalThis.location?.hostname ?? "", import.meta.env.MNTV_BUILD_TARGET, import.meta.env.MODE,
);

export type ArtistCredit = { provider: "spotify" | "deezer"; id: string; name: string };
/** `others` are the artists credited after the first; `song` is the Spotify track being played. */
export type StoryRequest = { credit: ArtistCredit; track?: string; album?: string; others?: ArtistCredit[]; song?: string };

function webUrl(value: unknown): string | undefined {
  if (!isSafeUrl(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch { /* ignore unusable links */ }
}

const result = z.object({
  status: z.literal("ok"),
  artistId: z.string().uuid(),
  generating: z.boolean(),
  stories: z.object({ track: z.unknown().array(), album: z.unknown().array(), artist: z.unknown().array() }),
});

const card = z.object({
  id: z.string().uuid(),
  kind: z.enum(["track", "album", "artist", "discovery"]),
  headline: z.string().trim().min(1),
  text: z.string().trim().min(1),
  imageUrl: z.unknown().transform(webUrl),
  source: z.object({
    title: z.string().nullish(),
    url: z.string().transform(webUrl).pipe(z.string()),
  }),
  // Another artist owns the story; the API links it to this one as well.
  linked: z.literal(true).optional().catch(undefined),
});

/** On a song with several artists: `about` is whose story it is, `together` one about them both. */
export type PublishedStory = z.output<typeof card> & { about?: string; together?: boolean };
export type StoryFeed = {
  stories: PublishedStory[];
  generating: boolean;
  research?: "starting" | "failed" | "finished" | "disabled";
  limited?: boolean;
  delayed?: boolean;
  /** The app could not confirm which recording is playing. */
  unmatched?: boolean;
  /** The recording is known, but Music Nerd has no single artist for its credit. */
  missing?: boolean;
  /** `generating` is the first artist's own job; the feed's flag also covers the other artists'. */
  gap?: { artistId: string; generating?: boolean; refresh: (signal: AbortSignal) => Promise<StoryFeed> };
  /** A song with several credited artists: the song on Spotify, its first artist, the other
   *  artists with no stories of their own yet, and how to read all of it again. */
  shared?: { song?: string; artistId: string; uncovered: string[]; refresh: (signal: AbortSignal) => Promise<StoryFeed> };
};
const empty: StoryFeed = { stories: [], generating: false };

// A read stays on the API it started with, from the artist lookup on.
function get(api: StoriesApi, path: string, signal: AbortSignal): Promise<unknown> {
  return untilSwitched(api, signal, async request => {
    if (!api.origin) throw new Error("Music Nerd Stories unavailable");
    const response = await fetch(api.origin + path, {
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal: request,
    });
    if (!response.ok) throw new Error("Music Nerd Stories unavailable");
    return response.json();
  });
}

/** A whole name inside a longer text, as in "Song (feat. Ava Max)": never "Prince" in "Princess". */
export function mentions(text: string, name: string) {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return !!escaped && new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

export function sameLabel(a: string, b: string) {
  const normalize = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  return !!a.trim() && normalize(a) === normalize(b);
}

// Artist IDs differ between the APIs. Look the artist up again on every read.
async function resolveArtist(api: StoriesApi, { provider, id, name }: ArtistCredit, signal: AbortSignal) {
  const spotify = provider === "spotify";
  if (!(spotify ? /^[a-zA-Z0-9]{22}$/ : /^[1-9]\d*$/).test(id) || !name.trim()) return;
  // On the current API an unqualified name may create an artist. Request
  // a read-only exact provider lookup and independently check the binding.
  const params = new URLSearchParams({
    name: spotify ? "spotify:artist:" + id : "https://www.deezer.com/artist/" + id,
    readOnly: "true",
  });
  const { artists } = z.object({ artists: z.unknown().array() }).parse(await get(api, "/api/artists?" + params, signal));
  const binding = z.object({
    id: z.string().uuid(), name: z.string(), isExternalOnly: z.literal(false),
    spotify: z.string().nullish(), deezer: z.string().nullish(),
  }).refine(row => row[provider] === id);
  const matches = artists.map(row => binding.safeParse(row)).filter(row => row.success);
  if (matches.length !== 1 || !sameLabel(matches[0].data.name, name)) return;
  return matches[0].data.id;
}

/** GET only. Never send a client credential, profile, tier or listening history. */
export async function readStories(request: StoryRequest, signal: AbortSignal): Promise<StoryFeed> {
  const api = storiesApi();
  const artistId = await resolveArtist(api, request.credit, signal);
  if (signal.aborted) return empty;
  if (!artistId) return { ...empty, missing: true };
  const query = new URLSearchParams();
  for (const key of ["track", "album"] as const) {
    const value = request[key]?.trim();
    if (value && value.length <= 200 && !value.includes("\0")) query.set(key, value);
  }
  const path = "/api/artist/" + artistId + "/stories" + (query.toString() ? "?" + query : "");
  // Everyone else on the song that Music Nerd has. One who can't be matched is left out.
  const others = (await Promise.all((request.others ?? []).slice(0, 5).map(async other => {
    const id = await resolveArtist(api, other, signal).catch(() => undefined);
    return id && id !== artistId ? { artistId: id, name: other.name } : undefined;
  }))).filter(other => !!other);
  if (signal.aborted) return empty;
  return readPage(api, path, artistId, query, signal,
    others.length ? { name: request.credit.name, others, song: request.song } : undefined);
}

type Shared = { name: string; others: { artistId: string; name: string }[]; song?: string };

/** One artist's own feed: their artist and discovery stories, and whether a job is running. */
async function artistFeed(api: StoriesApi, artistId: string, signal: AbortSignal) {
  const data = result.parse(await get(api, "/api/artist/" + artistId + "/stories", signal));
  if (data.artistId !== artistId) throw new Error("Unexpected Stories artist");
  return { generating: data.generating, rows: editorial(data.stories.artist) };
}

const editorial = (rows: unknown[]) => rows.flatMap(raw => {
  const parsed = card.safeParse(raw);
  return parsed.success && (parsed.data.kind === "artist" || parsed.data.kind === "discovery") ? [parsed.data] : [];
});

/**
 * A song with several artists: stories about them together lead, then each
 * artist's own stories take turns, the first-credited artist first. A story
 * is about them together when the API links it to more than one of them, or
 * when one artist's story names another by their whole name.
 */
async function shareFeed(api: StoriesApi, own: PublishedStory[], lead: PublishedStory[], all: PublishedStory[],
  shared: Shared, signal: AbortSignal) {
  const feeds = await Promise.all(shared.others.map(async other => ({
    ...other, ...await artistFeed(api, other.artistId, signal).catch(() => ({ generating: false, rows: [] as PublishedStory[] })),
  })));
  const everyone = [{ name: shared.name, rows: all }, ...feeds];
  const together = new Map<string, PublishedStory>();
  for (const artist of everyone) {
    for (const story of artist.rows) {
      const names = everyone.some(other => other.name !== artist.name && mentions(story.headline + "\n" + story.text, other.name));
      if ((story.linked || names) && !together.has(story.id)) together.set(story.id, { ...story, together: true });
    }
  }
  const solo = (rows: PublishedStory[], about: string) =>
    rows.filter(story => !story.linked && !together.has(story.id)).map(story => ({ ...story, about }));
  const turns = [solo(own, shared.name), ...feeds.map(feed => solo(feed.rows.filter(story => story.kind === "artist"), feed.name))];
  const stories = [...lead, ...together.values()];
  const seen = new Set(stories.map(story => story.id));
  for (let turn = 0; turns.some(list => turn < list.length); turn++) {
    for (const list of turns) {
      const story = list[turn];
      if (story && !seen.has(story.id)) {
        seen.add(story.id);
        stories.push(story);
      }
    }
  }
  return {
    stories,
    generating: feeds.some(feed => feed.generating),
    // Only their own artist stories count: a linked one is the other artist's research.
    uncovered: feeds.filter(feed => !feed.rows.some(story => story.kind === "artist" && !story.linked))
      .map(feed => feed.artistId),
  };
}

async function readPage(api: StoriesApi, path: string, artistId: string, query: URLSearchParams,
  signal: AbortSignal, shared?: Shared): Promise<StoryFeed> {
  const data = result.parse(await get(api, path, signal));
  if (data.artistId !== artistId) throw new Error("Unexpected Stories artist");
  // The default response keeps support outside the editorial lists. Never
  // turn a CTA into a fact, even if an older response mixes it into a list.
  const seen = new Set<string>();
  const gap = query.has("track") && isStoryCoverageGap(data.stories);
  const stories: PublishedStory[] = [];
  for (const kind of ["track", "album", "artist", "discovery"] as const) {
    if ((kind === "track" || kind === "album") && !query.has(kind)) continue;
    for (const raw of data.stories[kind === "discovery" ? "artist" : kind]) {
      const parsed = card.safeParse(raw);
      if (!parsed.success || parsed.data.kind !== kind || seen.has(parsed.data.id)) continue;
      seen.add(parsed.data.id);
      stories.push(parsed.data);
    }
    if (stories.length) break;
  }
  const refresh = (next: AbortSignal) => readPage(api, path, artistId, query, next, shared);
  // A discovery can be the fallback while idle. While waiting for a story,
  // let the research status take its place, including when joining a job.
  const shown = gap && data.generating ? [] : stories;
  const feed: StoryFeed = {
    stories: shown, generating: data.generating,
    gap: gap ? { artistId, generating: data.generating, refresh } : undefined,
  };
  if (!shared || signal.aborted) return feed;
  // The song's own stories lead as they are. The first artist's own stories take turns with the others'.
  const song = shown.some(story => story.kind === "track" || story.kind === "album");
  const merged = await shareFeed(api, song ? [] : shown.filter(story => story.kind === "artist"),
    song ? shown : [], editorial(data.stories.artist), shared, signal);
  return {
    ...feed,
    // With nothing from anyone, the first artist's own fallback stays as it was.
    stories: merged.stories.length ? merged.stories : shown,
    generating: data.generating || merged.generating,
    shared: { song: shared.song, artistId, uncovered: merged.uncovered, refresh },
  };
}

export function storySource(story: PublishedStory) {
  const { url, title } = story.source;
  const location = new URL(url);
  const publisher = title && location.pathname.startsWith("/storage/v1/object/public/vault-files/")
    ? title.replace(/_/g, " ") : location.hostname.replace(/^www\./, "");
  return { id: story.id, type: "article" as const, url, title: title || publisher, publisher };
}

export async function readArtistUpdates(artist: string, id: string | undefined, apple: boolean,
  signal: AbortSignal): Promise<ArtistUpdate[]> {
  if (!id) return [];
  const credit = apple ? appleArtists.get(id) : { provider: "spotify" as const, id, name: artist };
  if (!credit || !sameLabel(credit.name, artist)) return [];
  const { stories } = await readStories({ credit }, signal);
  return stories.map(story => ({
    artistId: id, artistName: artist, artistImageUrl: story.imageUrl || "",
    kind: "fact", headline: story.headline, body: story.text, source: storySource(story), nuggetId: story.id,
  }));
}
