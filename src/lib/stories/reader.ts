import { z } from "zod";
import { isSafeUrl } from "@/lib/urlSafety";
import { appleArtists } from "./stagingCatalog";
import type { ArtistUpdate } from "@/hooks/useArtistUpdates";

// Vercel preview and custom staging both use Vite's production mode.
// Production and ordinary local builds retain their current behavior.
export function isStoryReview(host: string, target: string, mode: string) {
  if (host === "staging.mntv.musicnerd.net") return true;
  if (host.endsWith(".vercel.app")) return target === "staging" || target === "preview";
  return mode === "staging" && ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

export const STAGING_STORIES = isStoryReview(
  globalThis.location?.hostname ?? "", import.meta.env.MNTV_BUILD_TARGET, import.meta.env.MODE,
);

const origin = "https://musicnerd-api-staging.vercel.app";

export type ArtistCredit = { provider: "spotify" | "deezer"; id: string; name: string };
export type StoryRequest = { credit: ArtistCredit; track?: string; album?: string };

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
});

export type PublishedStory = z.output<typeof card>;
export type StoryFeed = {
  stories: PublishedStory[];
  generating: boolean;
  research?: "starting" | "failed" | "finished" | "disabled";
  limited?: boolean;
  delayed?: boolean;
  unmatched?: boolean;
  gap?: { artistId: string; refresh: (signal: AbortSignal) => Promise<StoryFeed> };
};
const empty: StoryFeed = { stories: [], generating: false };

async function get(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(origin + path, {
    credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal,
  });
  if (!response.ok) throw new Error("Music Nerd Stories unavailable");
  return response.json();
}

export function sameLabel(a: string, b: string) {
  const normalize = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  return !!a.trim() && normalize(a) === normalize(b);
}

async function resolveArtist({ provider, id, name }: ArtistCredit, signal: AbortSignal) {
  const spotify = provider === "spotify";
  if (!(spotify ? /^[a-zA-Z0-9]{22}$/ : /^[1-9]\d*$/).test(id) || !name.trim()) return;
  // On the current API an unqualified name may create an artist. Request
  // a read-only exact provider lookup and independently check the binding.
  const params = new URLSearchParams({
    name: spotify ? "spotify:artist:" + id : "https://www.deezer.com/artist/" + id,
    readOnly: "true",
  });
  const { artists } = z.object({ artists: z.unknown().array() }).parse(await get("/api/artists?" + params, signal));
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
  const artistId = await resolveArtist(request.credit, signal);
  if (!artistId || signal.aborted) return empty;
  const query = new URLSearchParams();
  for (const key of ["track", "album"] as const) {
    const value = request[key]?.trim();
    if (value && value.length <= 200 && !value.includes("\0")) query.set(key, value);
  }
  const path = "/api/artist/" + artistId + "/stories" + (query.toString() ? "?" + query : "");
  return readPage(path, artistId, query, signal);
}

async function readPage(path: string, artistId: string, query: URLSearchParams, signal: AbortSignal): Promise<StoryFeed> {
  const data = result.parse(await get(path, signal));
  if (data.artistId !== artistId) throw new Error("Unexpected Stories artist");
  // The default response keeps support outside the editorial lists. Never
  // turn a CTA into a fact, even if an older response mixes it into a list.
  const seen = new Set<string>();
  for (const kind of ["track", "album", "artist", "discovery"] as const) {
    if ((kind === "track" || kind === "album") && !query.has(kind)) continue;
    const stories: PublishedStory[] = [];
    for (const raw of data.stories[kind === "discovery" ? "artist" : kind]) {
      const parsed = card.safeParse(raw);
      if (!parsed.success || parsed.data.kind !== kind || seen.has(parsed.data.id)) continue;
      seen.add(parsed.data.id);
      stories.push(parsed.data);
    }
    if (stories.length) return { stories, generating: data.generating };
  }
  // Rejected content is not proof that an artist needs paid research.
  // Never attach the follow-up to browsing or a malformed response.
  const gap = query.has("track") && Object.values(data.stories).every(rows =>
    rows.every(row => row !== null && typeof row === "object" && "kind" in row && row.kind === "support"));
  return {
    stories: [], generating: data.generating,
    gap: gap ? { artistId, refresh: next => readPage(path, artistId, query, next) } : undefined,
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
