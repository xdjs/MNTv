import { isStoryCoverageGap } from "../../../supabase/functions/_shared/isStoryCoverageGap";
import { z } from "zod";
import { isSafeUrl } from "@/lib/urlSafety";
import { PUBLIC_BUILD } from "./buildKind";
import { storiesApi, type StoriesApi } from "./environment";
import { applePageCredit, type ArtistSong } from "./applePageCredit";
import { appleArtists } from "./stagingCatalog";
import { untilSwitched } from "./untilSwitched";
import type { ArtistUpdate } from "@/hooks/useArtistUpdates";

// Vercel preview and custom staging both use Vite's production mode.
// The public reader is selected at build time. Local review is opt-in.
// The internal iPhone build serves the app from capacitor://localhost.
export function isStoryReview(host: string, target: string, mode: string) {
  if (host === "staging.mntv.musicnerd.net") return true;
  if (host.endsWith(".vercel.app")) return target === "staging" || target === "preview";
  return (mode === "staging" || mode === "internal") && ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

// Only review builds can see the example catalog or use session-only saves.
export const STAGING_STORIES = !PUBLIC_BUILD && isStoryReview(
  globalThis.location?.hostname ?? "", import.meta.env.MNTV_BUILD_TARGET, import.meta.env.MODE,
);

export const SHARED_STORIES = PUBLIC_BUILD || STAGING_STORIES;

export type ArtistCredit = { provider: "spotify" | "deezer"; id: string; name: string };
/** The first credit leads. A song is identified by Spotify track ID or ISRC. */
export type StoryRequest = { credit: ArtistCredit; track?: string; album?: string; others?: ArtistCredit[]; song?: string; readOnly?: boolean };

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

/** `song`: the story names the song being played. On a song with several artists: `about` is
 *  whose story it is, `together` one about them both. */
export type PublishedStory = z.output<typeof card> & {
  about?: string; together?: boolean; song?: boolean;
  /** Researched for the song, and about its album: labelled as the album's. */
  ofAlbum?: boolean;
};
export type StoryFeed = {
  stories: PublishedStory[];
  generating: boolean;
  research?: "starting" | "failed" | "finished" | "disabled";
  limited?: boolean;
  delayed?: boolean;
  /** The identity service is unavailable. A retry may resolve the artist. */
  lookupUnavailable?: boolean;
  /** The app could not confirm which recording is playing. */
  unmatched?: boolean;
  missing?: boolean;
  /** The first artist’s own job and, when known, its recording. */
  gap?: { artistId: string; generating?: boolean; about?: { track: string; song: string };
    refresh: (signal: AbortSignal) => Promise<StoryFeed> };
  /** A song with several credited artists: the song on Spotify, its first artist, the other
   *  artists with no stories of their own yet, and how to read all of it again. */
  shared?: { song?: string; artistId: string; leadUncovered?: boolean; uncovered: string[]; refresh: (signal: AbortSignal) => Promise<StoryFeed> };
  songGap?: { artistId: string; generating?: boolean; title: string; song: string; refresh: (signal: AbortSignal) => Promise<StoryFeed> };
};
const empty: StoryFeed = { stories: [], generating: false };

class ArtistLookupUnavailable extends Error {}
// Rotating artists, tab focus and the player can all request the same
// lookup. Briefly remember a provider outage for just that API and ID.
const pausedLookups = new WeakMap<StoriesApi, Map<string, number>>();

// A read stays on the API it started with, from the artist lookup on.
function get(api: StoriesApi, path: string, signal: AbortSignal): Promise<unknown> {
  return untilSwitched(api, signal, async request => {
    if (!api.origin) throw new Error("Music Nerd Stories unavailable");
    const lookup = path.startsWith("/api/artists?");
    if (lookup && (pausedLookups.get(api)?.get(path) ?? 0) > Date.now()) throw new ArtistLookupUnavailable();
    const response = await fetch(api.origin + path, {
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal: request,
    });
    if (lookup && !request.aborted && (response.status === 429 || response.status === 503)) {
      // Another artist may have finished while this request was in flight.
      const entries = pausedLookups.get(api) ?? new Map<string, number>();
      if (entries.size >= 32) entries.delete(entries.keys().next().value!);
      const retry = response.headers.get("Retry-After")?.trim();
      const now = Date.now();
      const until = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? "");
      const retryAt = Number.isFinite(until) && until > now ? until : now + 60_000;
      entries.set(path, Math.max(retryAt, entries.get(path) ?? 0));
      pausedLookups.set(api, entries);
      throw new ArtistLookupUnavailable();
    }
    if (!response.ok) throw new Error("Music Nerd Stories unavailable");
    if (lookup) pausedLookups.get(api)?.delete(path);
    return response.json();
  });
}

/** A whole name inside a longer text, as in "Song (feat. Ava Max)": never "Prince" in "Princess".
 *  `exact` also needs its capitals, so "the future of trap" never names Future. */
export function mentions(text: string, name: string, exact = false) {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return !!escaped && new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, exact ? "u" : "iu").test(text);
}

/**
 * The title a story would use for a song: without what a service appends
 * ("(feat. Miguel)", "- Single", "[Remastered]"). Too short to tell from an
 * ordinary word is no title at all.
 */
export function songTitle(track: string | null | undefined) {
  const title = (track ?? "").split(/\s+[([]|\s+-\s+/)[0].trim();
  return title.length >= 3 ? title : "";
}

/**
 * Whether a text names a song. A title in quotation marks counts in any case. Unquoted, it
 * must be more than one word, written with a capital, and match exactly: a one-word or
 * lowercase title ("Stay", "happier") is an ordinary word too often to trust. A song named
 * after one of its artists names nothing.
 */
export function namesSong(text: string, title: string, artists: string[] = []) {
  const plain = (value: string) => value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const wanted = plain(title).trim();
  if (!wanted || artists.some(name => sameLabel(name, wanted))) return false;
  const body = plain(text);
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (new RegExp(`["']${escaped}[,.!?]?["']`, "i").test(body)) return true;
  return /\s/.test(wanted) && /\p{Lu}/u.test(wanted) && mentions(body, wanted, true);
}

/** A text as it would be said aloud: case, punctuation and "&" for "and" make no difference. */
const said = (text: string) => " " + text.normalize("NFKC").toLowerCase().replace(/&|\+/g, " and ")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";

/**
 * A title as a story would say it: often without its leading "The" ("Wall Street Shuffle" for
 * "The Wall Street Shuffle"). The article stays when only one word would be left ("The End").
 */
function saidTitle(title: string) {
  const whole = said(title);
  const bare = whole.replace(/^ (the|a|an) /, " ");
  return bare.trim().includes(" ") ? bare : whole;
}

/** Trust the verified track scope even when the writer uses a pronoun. Only
 * explicit album context earns an album label. */
function aboutSong(story: PublishedStory, title: string, artists: string[], album?: string | null): PublishedStory {
  const text = story.headline + "\n" + story.text;
  if (story.kind === "track") {
    const albumContext = title && !said(text).includes(saidTitle(title)) &&
      (mentions(text, "album") || album && namesSong(text, album, artists));
    return albumContext ? { ...story, song: true, ofAlbum: true } : { ...story, song: true };
  }
  return story.kind === "artist" && namesSong(text, title, artists) ? { ...story, song: true } : story;
}

/** Stories about the song first, then those about its album, in their own order; the rest keep theirs. */
function songFirst(stories: PublishedStory[]) {
  return [...stories.filter(story => story.song && !story.ofAlbum), ...stories.filter(story => story.ofAlbum),
    ...stories.filter(story => !story.song)];
}

export function sameLabel(a: string, b: string) {
  const normalize = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  return !!a.trim() && normalize(a) === normalize(b);
}

// Artist IDs differ between the APIs. Look the artist up again on every read.
export async function resolveArtist(api: StoriesApi, { provider, id, name }: ArtistCredit, signal: AbortSignal) {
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
  try {
    return await loadStories(request, signal);
  } catch (error) {
    if (error instanceof ArtistLookupUnavailable) return { ...empty, lookupUnavailable: true };
    throw error;
  }
}

async function loadStories(request: StoryRequest, signal: AbortSignal): Promise<StoryFeed> {
  const api = storiesApi();
  const [artistId, credits] = await Promise.all([
    resolveArtist(api, request.credit, signal),
    Promise.all((request.others ?? []).slice(0, 5).map(async other => {
      const id = await resolveArtist(api, other, briefly(signal)).catch(() => undefined);
      return id ? { artistId: id, name: other.name } : undefined;
    })),
  ]);
  if (signal.aborted) return empty;
  const others = credits.filter(other => !!other && other.artistId !== artistId)
    .filter((other, at, all) => all.findIndex(o => o.artistId === other.artistId) === at);
  const shared = others.length ? { name: request.credit.name, others, song: request.song } : undefined;
  if (!artistId) {
    // Valid guests can supply their own stories, never a lead recording or a research target.
    const stories = shared ? shareFeed([], [], shared, await otherFeeds(api, shared, signal)).stories : [];
    return { ...empty, stories, missing: true };
  }
  const query = new URLSearchParams();
  for (const key of ["track", "album"] as const) {
    const value = request[key]?.trim();
    if (value && value.length <= 200 && !value.includes("\0")) query.set(key, value);
  }
  const path = "/api/artist/" + artistId + "/stories" + (query.toString() ? "?" + query : "");
  return readPage(api, path, artistId, query, signal, request.credit.name, shared, request.song);
}

type Shared = { name: string; others: { artistId: string; name: string }[]; song?: string };

/** Another artist on the song never holds up the first artist's stories for long. */
function briefly(signal: AbortSignal) {
  const limit = new AbortController();
  if (signal.aborted) limit.abort();
  else {
    signal.addEventListener("abort", () => limit.abort(), { once: true });
    setTimeout(() => limit.abort(), 3500);
  }
  return limit.signal;
}

/** One artist's own feed: their artist and discovery stories, and whether a job is running. */
async function artistFeed(api: StoriesApi, artistId: string, signal: AbortSignal) {
  const data = result.parse(await get(api, "/api/artist/" + artistId + "/stories", signal));
  if (data.artistId !== artistId) throw new Error("Unexpected Stories artist");
  const uncovered = isStoryCoverageGap({ artist: data.stories.artist, album: [], track: [] });
  return { generating: data.generating, rows: editorial(data.stories.artist), uncovered };
}

const editorial = (rows: unknown[]) => rows.flatMap(raw => {
  const parsed = card.safeParse(raw);
  return parsed.success && (parsed.data.kind === "artist" || parsed.data.kind === "discovery") ? [parsed.data] : [];
});

function otherFeeds(api: StoriesApi, shared: Shared, signal: AbortSignal) {
  return Promise.all(shared.others.map(async other => ({
    ...other,
    ...await artistFeed(api, other.artistId, briefly(signal))
      .catch(() => ({ generating: false, rows: [] as PublishedStory[], uncovered: false })),
  })));
}

// The song leads, then collaborations, then each artist takes a turn.
function shareFeed(lead: PublishedStory[], all: PublishedStory[], shared: Shared,
  feeds: Awaited<ReturnType<typeof otherFeeds>>, title = "") {
  const everyone = [{ name: shared.name, rows: all }, ...feeds];
  const credited = everyone.map(artist => artist.name);
  // Any of these artists' stories that names the song joins the song's own stories, in front.
  const named = new Map<string, PublishedStory>();
  for (const artist of everyone) {
    for (const story of artist.rows) {
      const told = aboutSong(story, title, credited);
      if (told.song && !named.has(story.id) && !lead.some(l => l.id === story.id)) named.set(story.id, told);
    }
  }
  lead = songFirst([...lead, ...named.values()]);
  const feedsWith = new Map<string, number>();
  for (const artist of everyone) {
    for (const id of new Set(artist.rows.map(story => story.id))) feedsWith.set(id, (feedsWith.get(id) ?? 0) + 1);
  }
  const led = new Set(lead.map(story => story.id));
  const together = new Map<string, PublishedStory>();
  everyone.forEach((artist, at) => {
    for (const story of artist.rows) {
      if (led.has(story.id) || together.has(story.id)) continue;
      const names = everyone.some((other, index) => index !== at &&
        mentions(story.headline + "\n" + story.text, other.name, true));
      if ((feedsWith.get(story.id) ?? 0) > 1 || names) together.set(story.id, { ...story, together: true });
    }
  });
  // Their artist stories only: a recommendation is a fallback, never a turn.
  const turns = everyone.map(artist => artist.rows
    .filter(story => story.kind === "artist" && !together.has(story.id) && !led.has(story.id))
    .map(story => ({ ...story, about: artist.name })));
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
    uncovered: feeds.filter(feed => feed.uncovered).map(feed => feed.artistId),
  };
}

async function readPage(api: StoriesApi, path: string, artistId: string, query: URLSearchParams,
  signal: AbortSignal, artistName: string, shared?: Shared, songId?: string): Promise<StoryFeed> {
  const [raw, feeds] = await Promise.all([get(api, path, signal), shared ? otherFeeds(api, shared, signal) : []]);
  const data = result.parse(raw);
  if (data.artistId !== artistId) throw new Error("Unexpected Stories artist");
  // The default response keeps support outside the editorial lists. Never
  // turn a CTA into a fact, even if an older response mixes it into a list.
  const seen = new Set<string>();
  const { track: tracks, album, artist } = data.stories;
  const gap = query.has("track") && isStoryCoverageGap({ track: tracks, album, artist });
  const stories: PublishedStory[] = [];
  for (const kind of ["track", "album", "artist", "discovery"] as const) {
    if ((kind === "track" || kind === "album") && !query.has(kind)) continue;
    for (const raw of data.stories[kind === "discovery" ? "artist" : kind]) {
      const parsed = card.safeParse(raw);
      if (!parsed.success || parsed.data.kind !== kind || seen.has(parsed.data.id)) continue;
      seen.add(parsed.data.id);
      stories.push(parsed.data);
    }
    // Recommendations are a fallback when there are no editorial rows.
    if (kind === "artist" && stories.length) break;
  }
  const refresh = (next: AbortSignal) => readPage(api, path, artistId, query, next, artistName, shared, songId);
  // The artist's stories that name this song come first: they are what we know about it.
  const title = songTitle(query.get("track"));
  // A discovery can be the fallback while idle. While waiting for a story,
  // let the research status take its place, including when joining a job.
  const credited = [artistName, ...(shared?.others.map(other => other.name) ?? [])];
  const shown = gap && data.generating ? [] : songFirst(stories.map(story => aboutSong(story, title, credited, query.get("album"))));
  const feed: StoryFeed = {
    stories: shown, generating: data.generating,
    gap: gap ? { artistId, generating: data.generating, refresh } : undefined,
  };
  // An artist with stories and none researched for this song: the song is owed its own.
  const track = query.get("track");
  if (feed.gap && track && songId) feed.gap.about = { track, song: songId };
  // A malformed track row is not an empty recording.
  if (track && songId && !gap && stories.length && isStoryCoverageGap({ track: tracks, artist: [], album: [] })) {
    feed.songGap = { artistId, title: track, song: songId, generating: data.generating, refresh };
  }
  if (!shared || signal.aborted) return feed;
  // The song's and album's own stories lead as they are. Every artist's own stories then
  // take turns, the first artist's included, each saying whose it is.
  const lead = shown.filter(story => story.kind === "track" || story.kind === "album");
  const merged = shareFeed(lead, editorial(data.stories.artist), shared, feeds, title);
  return {
    ...feed,
    // With nothing from anyone, the first artist's own fallback stays as it was.
    stories: merged.stories.length ? merged.stories : shown,
    generating: data.generating || merged.generating,
    shared: { song: shared.song, artistId, uncovered: merged.uncovered, refresh,
      leadUncovered: isStoryCoverageGap({ artist, track: [], album: [] }) },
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
  signal: AbortSignal, songs: ArtistSong[] = []): Promise<ArtistUpdate[]> {
  if (!id) return [];
  const credit = apple ? appleArtists.get(id) ?? await applePageCredit(artist, id, songs, signal)
    : { provider: "spotify" as const, id, name: artist };
  if (!credit || !sameLabel(credit.name, artist)) return [];
  return updatesForCredit(artist, id, credit, signal);
}

/** Keep the page's service ID for navigation even if the verified story credit is on another service. */
export async function updatesForCredit(artist: string, id: string, credit: ArtistCredit, signal: AbortSignal): Promise<ArtistUpdate[]> {
  if (!sameLabel(credit.name, artist)) return [];
  const { stories, lookupUnavailable } = await readStories({ credit }, signal);
  if (lookupUnavailable) throw new ArtistLookupUnavailable();
  return stories.map(story => ({
    artistId: id, artistName: artist, artistImageUrl: story.imageUrl || "",
    kind: "fact", headline: story.headline, body: story.text, source: storySource(story), nuggetId: story.id,
  }));
}
