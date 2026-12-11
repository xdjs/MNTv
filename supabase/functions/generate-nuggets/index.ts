import { authorizePaidVerification } from "../_shared/authorizePaidVerification.ts";
import { normalizeCacheDuration } from "../_shared/normalizeCacheDuration.ts";
import { persistStreamedNuggets } from "../_shared/persistStreamedNuggets.ts";
import { nuggetCacheKey } from "../_shared/nuggetCacheKey.ts";
import { mentionedArtists } from "../_shared/mentionedArtists.ts";
import { generateVerifiedDeepDive } from "../_shared/generateVerifiedDeepDive.ts";
import { verifyFactSources } from "../_shared/verifyFactSources.ts";
import { buildSourcePassages, COPIED_RUN_WORDS, longestSharedRun, retellsToldPassage, toCitIndex, usablePassageSources } from "../_shared/sourcePassages.ts";
import { hasFactEvidence } from "../_shared/hasFactEvidence.ts";
// ⚠ DEPLOY GUARD: Do NOT run `supabase functions deploy generate-nuggets`
// from this branch.
//
// Production is v60 (Aug 8): the v57 cut plus TWO changes, both in this
// file's cache-write block — the server-side nugget_cache merge, and
// failing loudly rather than silently overwriting when the prior row
// cannot be read. The exact deployed source is recorded on branch
// `deploy/wave-merge-on-v57`.
//
// This file still holds work that has NOT shipped and must not:
//   • prompt-quality work (Task #28 — banned phrase lists, catalog-source
//     allowlist, collaborator context), unvalidated against Pete's
//     50-example test set
//   • rotation / liked-tracks cascade, PR #82 round 3, recommendedArtist
//   • 13 unvalidated Constitution rules in ./constitution.ts
//
// Deploying from here ships all of that. It also uploads the function's
// whole IMPORT GRAPH — constitution.ts and _shared/apple-token.ts, not
// just index.ts — which is how v58 leaked those Constitution rules to
// production for about a minute on Aug 4: only index.ts had been
// reverted to the production cut. If you ever need to deploy a targeted
// fix, diff EVERY file in that graph against the deployed cut, not just
// the one you changed. (Files in the folder that nothing imports, like
// index.pre-exa-backup.ts, are not uploaded.)
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { getAppleDeveloperToken } from "../_shared/apple-token.ts";
import { geminiGenerate, MODELS } from "../_shared/llm.ts";
import { isSubjectImageQuery, isUsableImageQuery } from "../_shared/nuggetImageSubject.ts";
import { copyNamesImageSubject } from "../_shared/copyNamesImageSubject.ts";
import { ImageKeySet, mayReuseArtistPhoto, pickVerifiedArticleImage, type ImageData } from "../_shared/nuggetImageFallback.ts";
import { CONSTITUTION_PREAMBLE, CONSTITUTION_WRITER_RULES, CONSTITUTION_SCORING_CRITERIA, MAX_CONSTITUTION_SCORE } from "./constitution.ts";

// Admin client for the server-side nugget_cache upsert. Module-level so we
// don't pay import + client construction on every request. The key fallback
// covers the legacy SUPABASE_SERVICE_ROLE_KEY name used by older deployments.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ADMIN_KEY =
  Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cacheAdminClient = SUPABASE_ADMIN_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ADMIN_KEY)
  : null;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, accept, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// ── YouTube Data API search ──────────────────────────────────────────
interface YTVideo {
  videoId: string;
  title: string;
  channelTitle: string;
}

async function searchYouTube(query: string, apiKey: string): Promise<YTVideo[]> {
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("q", query);
  url.searchParams.set("type", "video");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("maxResults", "5");
  url.searchParams.set("key", apiKey);

  const res = await fetch(url.toString());
  if (!res.ok) {
    const errText = await res.text();
    console.error("YouTube search failed:", res.status, errText);
    return [];
  }
  const data = await res.json();
  return (data.items || [])
    .map((item: any) => ({
      videoId: item.id?.videoId,
      title: item.snippet?.title,
      channelTitle: item.snippet?.channelTitle,
    }))
    .filter((v: YTVideo) => v.videoId);
}

// ── Fetch transcript via Innertube ───────────────────────────────────
async function fetchTranscript(videoId: string): Promise<string | null> {
  try {
    const playerRes = await fetch(
      "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: { clientName: "WEB", clientVersion: "2.20240101.00.00", hl: "en" },
          },
        }),
      }
    );
    if (!playerRes.ok) return null;
    const playerData = await playerRes.json();

    const captionTracks =
      playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!captionTracks?.length) return null;

    const enTrack = captionTracks.find(
      (t: any) => t.languageCode === "en" || t.languageCode?.startsWith("en")
    );
    const track = enTrack || captionTracks[0];
    if (!track.baseUrl) return null;

    const captionRes = await fetch(track.baseUrl);
    if (!captionRes.ok) return null;
    const xml = await captionRes.text();

    const textSegments = xml
      .match(/<text[^>]*>([\s\S]*?)<\/text>/g)
      ?.map((seg) =>
        seg
          .replace(/<[^>]+>/g, "")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&apos;/g, "'")
      );

    if (!textSegments?.length) return null;
    let transcript = textSegments.join(" ");
    if (transcript.length > 4000) transcript = transcript.slice(0, 4000) + "...";
    return transcript;
  } catch (e) {
    console.error(`Transcript fetch failed for ${videoId}:`, e);
    return null;
  }
}

// ── Spotify artist data (genres + related artists) ──────────────────
let spotifyTokenCache: string | null = null;
let spotifyTokenExpiry = 0;

async function getSpotifyAppToken(): Promise<string | null> {
  if (spotifyTokenCache && Date.now() < spotifyTokenExpiry) return spotifyTokenCache;
  const clientId = Deno.env.get("SPOTIFY_CLIENT_ID");
  const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  try {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) return null;
    const data = await res.json();
    spotifyTokenCache = data.access_token;
    spotifyTokenExpiry = Date.now() + (data.expires_in - 300) * 1000;
    return spotifyTokenCache;
  } catch { return null; }
}

// NAMING DEBT: this interface is now populated by both Spotify and Apple
// Music paths. The "Spotify" prefix is legacy from the single-service era.
// Rename to `ArtistEnrichmentInfo` or similar when touching the broader
// spotify* → catalog-agnostic rename tracked in #51.
interface SpotifyArtistInfo {
  genres: string[];
  relatedArtists: string[];
  topTrackNames: string[];
  albumNames: string[];
  followers: number;
}

async function fetchSpotifyArtistInfo(artistName: string, spotifyTrackId?: string): Promise<SpotifyArtistInfo | null> {
  try {
    const token = await getSpotifyAppToken();
    if (!token) return null;

    let artist: any = null;

    // When a track ID is available, resolve the artist from the track directly.
    // This prevents name collisions where two artists share the same name.
    if (spotifyTrackId) {
      const trackRes = await fetch(`https://api.spotify.com/v1/tracks/${spotifyTrackId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (trackRes.ok) {
        const trackData = await trackRes.json();
        const primaryArtistId = trackData?.artists?.[0]?.id;
        if (primaryArtistId) {
          const artistRes = await fetch(`https://api.spotify.com/v1/artists/${primaryArtistId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (artistRes.ok) {
            artist = await artistRes.json();
            console.log(`[Spotify] Resolved artist from track ID: ${artist.name} (${primaryArtistId})`);
          }
        }
      }
    }

    // Fallback: search by name if track-based resolution failed
    if (!artist) {
      const q = encodeURIComponent(artistName.trim());
      const searchRes = await fetch(`https://api.spotify.com/v1/search?type=artist&limit=1&q=${q}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!searchRes.ok) return null;
      const searchData = await searchRes.json();
      artist = searchData?.artists?.items?.[0];
    }
    if (!artist) return null;

    // Fetch top tracks + albums in parallel — these give Gemini genre clues
    const [topTracksRes, albumsRes] = await Promise.all([
      fetch(`https://api.spotify.com/v1/artists/${artist.id}/top-tracks?market=US`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`https://api.spotify.com/v1/artists/${artist.id}/albums?include_groups=album,single&limit=20&market=US`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    const topTracksData = topTracksRes.ok ? await topTracksRes.json() : null;
    const albumsData = albumsRes.ok ? await albumsRes.json() : null;

    const topTrackNames = (topTracksData?.tracks || []).slice(0, 10).map((t: any) => t.name);
    const albumNames = (albumsData?.items || []).slice(0, 10).map((a: any) => a.name);

    console.log(`[Spotify] ${artistName}: ${artist.genres.length} genres, ${topTrackNames.length} tracks, ${albumNames.length} albums, ${artist.followers?.total || 0} followers`);

    return {
      genres: artist.genres || [],
      relatedArtists: [],
      topTrackNames,
      albumNames,
      followers: artist.followers?.total || 0,
    };
  } catch (e) {
    console.error("[Spotify] Artist info fetch failed:", e);
    return null;
  }
}

// ── Apple Music artist data (mirrors fetchSpotifyArtistInfo for Apple users) ──
//
// Apple Music users reach this path because the frontend sends an `appleTrackId`
// extracted from `apple:song:XXX` URIs. We use Apple's catalog API to resolve
// the track's canonical artist (avoiding name collisions the way the Spotify
// path uses /v1/tracks/:id) then fetch the artist's genre + top-songs view.
//
// Returns the same `SpotifyArtistInfo` shape so downstream prompt-building
// code (line ~1529 and Exa strategy selection) doesn't have to branch on
// service. Apple exposes no direct follower count, so `followers` is set
// to 0 — downstream popularity logic will treat Apple artists as SPARSE
// (conservative strategy) until we add a cross-service popularity signal.
// Apple catalog free-text fields (genre names, track names, album names) flow
// into the Gemini prompt. They're user-controllable at the Apple catalog level
// (artists self-submit release metadata), so a crafted entry could inject
// prompt instructions via newlines or break prompt structure via control chars.
// Strip anything that isn't a safe printable character. Cap length as a second
// line of defense against prompt stuffing.
function sanitizeCatalogField(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 200)
    .trim();
}

// Used for console.log / console.warn interpolation of user-supplied strings
// (artist names). Prevents log forgery via embedded newlines that would forge
// log lines that look like legitimate events from other subsystems.
function sanitizeForLog(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, " ").slice(0, 200);
}

// Apple catalog calls run on the user-blocking critical path (racing Exa in
// Promise.all). Cap each at this budget so a stuck Apple API response can't
// hang the entire nugget generation.
const APPLE_TIMEOUT_MS = 3000;

// Single fetch helper for all Apple Music calls — wraps the manual
// AbortController + setTimeout pattern (matching _shared/apple-utils.ts:360)
// so individual call sites stay terse and adding a new call site in the
// future can't accidentally skip the timeout or leak the timer. Propagates
// the Response; callers check .ok or catch AbortError at the outer boundary.
async function fetchWithAppleTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number = APPLE_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAppleArtistInfo(
  artistName: string,
  appleTrackId?: string,
): Promise<SpotifyArtistInfo | null> {
  try {
    const devToken = await getAppleDeveloperToken();
    if (!devToken) return null;

    // TODO(#51): storefront is hardcoded to 'us'. Artists prominent in other
    // storefronts (Japan, Korea, LatAm) may not surface cleanly in US catalog
    // name search. Track alongside the cross-service popularity signal
    // follow-up — both want a per-request catalog-locale parameter.
    const headers = { Authorization: `Bearer ${devToken}` };

    // Track ID route: Apple's song endpoint exposes the canonical artist
    // relationship, which we use to pick the exact artist page. Prevents
    // name collisions between homonymous artists (e.g. two bands called
    // "Nirvana"). Also captures the song's genreNames so downstream code
    // can merge them with the artist-level genre list.
    const safeArtistNameLog = sanitizeForLog(artistName);
    let appleArtistId: string | null = null;
    let songGenres: string[] = [];

    if (appleTrackId) {
      const songRes = await fetchWithAppleTimeout(
        `https://api.music.apple.com/v1/catalog/us/songs/${appleTrackId}?include=artists`,
        headers,
      );
      if (songRes.ok) {
        const songData = await songRes.json();
        const song = songData?.data?.[0];
        const rawSongGenres = song?.attributes?.genreNames;
        songGenres = Array.isArray(rawSongGenres) ? rawSongGenres : [];
        appleArtistId = song?.relationships?.artists?.data?.[0]?.id || null;
        if (appleArtistId) {
          console.log(`[Apple Music] Resolved artist from track ID: ${safeArtistNameLog} (${appleArtistId})`);
        }
      } else {
        // Log so Apple rate-limits (429) and upstream 5xx are distinguishable
        // from legitimate "track not found" in edge function logs.
        console.warn(`[Apple Music] songs/${appleTrackId} returned ${songRes.status}`);
      }
    }

    // Name-search fallback: if the track-based resolution failed (track id
    // invalid, song unavailable, relationship missing), fall back to the
    // catalog search endpoint. Matches the Spotify path's fallback.
    if (!appleArtistId) {
      const q = encodeURIComponent(artistName.trim());
      const searchRes = await fetchWithAppleTimeout(
        `https://api.music.apple.com/v1/catalog/us/search?types=artists&limit=1&term=${q}`,
        headers,
      );
      if (!searchRes.ok) {
        console.warn(`[Apple Music] search returned ${searchRes.status} for "${safeArtistNameLog}"`);
        return null;
      }
      const searchData = await searchRes.json();
      appleArtistId = searchData?.results?.artists?.data?.[0]?.id || null;
    }
    if (!appleArtistId) return null;

    // Fetch the artist page with views=top-songs so we get the top tracks
    // the same way Spotify's /artists/:id/top-tracks gives us a priority
    // list. `featured-release` surfaces the SINGLE most recent album —
    // Apple doesn't expose a paginated "all albums" view in a single call,
    // so Apple users get much narrower album context than Spotify (which
    // fetches up to 20). Acceptable for the first pass; exploring
    // `views=latest-release,full-albums` is a follow-up on #51.
    const artistRes = await fetchWithAppleTimeout(
      `https://api.music.apple.com/v1/catalog/us/artists/${appleArtistId}?views=top-songs,featured-release`,
      headers,
    );
    if (!artistRes.ok) {
      console.warn(`[Apple Music] artists/${appleArtistId} returned ${artistRes.status}`);
      return null;
    }
    const artistData = await artistRes.json();
    const artist = artistData?.data?.[0];
    if (!artist) return null;

    // Merge artist-level + song-level genres, strip Apple's "Music" catch-all
    // label (appears on every catalog item, zero signal), and sanitize each
    // value because these flow into the Gemini prompt where a crafted newline
    // could inject instructions. Array.isArray guard protects against
    // malformed Apple responses (null, string, object).
    const mergedGenres = new Set<string>();
    const rawArtistGenres = artist.attributes?.genreNames;
    if (Array.isArray(rawArtistGenres)) {
      for (const g of rawArtistGenres) {
        const clean = sanitizeCatalogField(g);
        if (clean && clean !== "Music") mergedGenres.add(clean);
      }
    }
    for (const g of songGenres) {
      const clean = sanitizeCatalogField(g);
      if (clean && clean !== "Music") mergedGenres.add(clean);
    }
    const genres: string[] = Array.from(mergedGenres);

    const rawTopSongs = artist.views?.["top-songs"]?.data;
    const topSongs: Array<{ attributes?: { name?: unknown } }> = Array.isArray(rawTopSongs) ? rawTopSongs : [];
    const topTrackNames: string[] = topSongs
      .slice(0, 10)
      .map((s) => sanitizeCatalogField(s?.attributes?.name))
      .filter((n): n is string => n.length > 0);

    // featured-release returns a single promoted album, so no slice needed —
    // the Array.isArray guard is the meaningful protection here.
    const rawFeaturedAlbums = artist.views?.["featured-release"]?.data;
    const featuredAlbums: Array<{ attributes?: { name?: unknown } }> = Array.isArray(rawFeaturedAlbums) ? rawFeaturedAlbums : [];
    const albumNames: string[] = featuredAlbums
      .map((a) => sanitizeCatalogField(a?.attributes?.name))
      .filter((n): n is string => n.length > 0);

    console.log(`[Apple Music] ${safeArtistNameLog}: ${genres.length} genres, ${topTrackNames.length} tracks, ${albumNames.length} albums`);

    return {
      genres,
      relatedArtists: [],
      topTrackNames,
      albumNames,
      followers: 0, // Apple exposes no direct follower count — see header comment
    };
  } catch (e) {
    console.error("[Apple Music] Artist info fetch failed:", e);
    return null;
  }
}

// ── Last.fm similar artists ──────────────────────────────────────────
interface LastFmSimilarArtist {
  name: string;
  match: number; // 0-1 similarity score
}

async function fetchLastFmSimilarArtists(artistName: string): Promise<LastFmSimilarArtist[]> {
  const apiKey = Deno.env.get("LASTFM_API_KEY");
  if (!apiKey) {
    console.log("[Last.fm] No LASTFM_API_KEY configured, skipping");
    return [];
  }
  try {
    const url = new URL("https://ws.audioscrobbler.com/2.0/");
    url.searchParams.set("method", "artist.getSimilar");
    url.searchParams.set("artist", artistName);
    url.searchParams.set("api_key", apiKey);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "10");
    url.searchParams.set("autocorrect", "1");

    const res = await fetch(url.toString());
    if (!res.ok) {
      console.log(`[Last.fm] artist.getSimilar failed: ${res.status}`);
      return [];
    }
    const data = await res.json();
    const artists = data?.similarartists?.artist || [];
    if (artists.length === 0) {
      console.log(`[Last.fm] No similar artists found for "${artistName}"`);
      return [];
    }
    const result = artists.map((a: any) => ({
      name: a.name as string,
      match: parseFloat(a.match) || 0,
    }));
    console.log(`[Last.fm] Found ${result.length} similar artists for "${artistName}": ${result.slice(0, 5).map((a: LastFmSimilarArtist) => a.name).join(", ")}`);
    return result;
  } catch (e) {
    console.error("[Last.fm] Error fetching similar artists:", e);
    return [];
  }
}

// Also fetch Last.fm genre tags for an artist
async function fetchLastFmArtistTags(artistName: string): Promise<string[]> {
  const apiKey = Deno.env.get("LASTFM_API_KEY");
  if (!apiKey) return [];
  try {
    const url = new URL("https://ws.audioscrobbler.com/2.0/");
    url.searchParams.set("method", "artist.getTopTags");
    url.searchParams.set("artist", artistName);
    url.searchParams.set("api_key", apiKey);
    url.searchParams.set("format", "json");
    url.searchParams.set("autocorrect", "1");

    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.toptags?.tag || [])
      .slice(0, 5)
      .map((t: any) => t.name as string)
      .filter((t: string) => t.toLowerCase() !== "seen live");
  } catch {
    return [];
  }
}

// ── Exa /answer API ─────────────────────────────────────────────────
interface ExaCitation {
  text?: string;
  citIndex: number;
  url: string;
  title: string;
  author: string | null;
  publishedDate: string | null;
  imageUrl: string | null;
  extraImageUrls?: string[];  // Additional images from Exa extras.imageLinks
}

interface ExaAnswer {
  label: string;
  answer: string;
  citations: ExaCitation[];
  costDollars: number;
}

interface ImageCandidate {
  label: string;        // "IMG-A1", "IMG-T2", "IMG-D1"
  group: "artist" | "track" | "discovery";
  mimeType: string;
  base64: string;
  sourceUrl: string;    // original URL for post-processing
  citIndex: number;
  citTitle: string;
}

// Extract image URLs from Exa citation text content
function extractImageUrl(text: string | undefined): string | null {
  if (!text) return null;
  // Match common image URL patterns in page content
  const imgPatterns = [
    /https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]*)?/gi,
    /https?:\/\/upload\.wikimedia\.org\/[^\s"'<>]+/gi,
    /https?:\/\/i\.scdn\.co\/[^\s"'<>]+/gi,
  ];
  for (const pattern of imgPatterns) {
    const matches = text.match(pattern);
    if (matches) {
      // Clean URLs: strip trailing markdown/punctuation artifacts and embedded markdown links
      const cleaned = matches.map(m => m.replace(/\]\(https?:\/\/.*$/, "").replace(/[)\]}>'"\\]+$/, ""));
      // Prefer larger images, skip thumbnails, icons, and placeholder images
      const good = cleaned.find(m =>
        !m.includes("icon") && !m.includes("logo") && !m.includes("favicon") &&
        !m.includes("1x1") && !m.includes("pixel") && !m.includes("no-image") &&
        !m.includes("no_image") && !m.includes("placeholder") && !m.includes("default") &&
        !m.includes("blank") && !m.includes("spacer") && !m.includes("dummy") &&
        !m.includes("revslider") && !m.includes("/plugins/") && m.length < 500
      );
      if (good) return good;
    }
  }
  return null;
}

// Search Exa with /search + contents instead of /answer for better entity control.
// Uses includeText to ensure pages actually mention the artist name.
async function searchExaPages(
  query: string,
  label: string,
  apiKey: string,
  citIndexStart: number,
  includeText?: string[],
  excludeText?: string[],
  options?: { numResults?: number; searchType?: string },
): Promise<ExaAnswer> {
  const body: any = {
    query,
    type: options?.searchType || "auto",
    numResults: options?.numResults || 5,
    livecrawl: "fallback",
    contents: {
      text: { maxCharacters: 6000 },
      highlights: { numSentences: 3, highlightsPerUrl: 3 },
      extras: { imageLinks: 3 },
    },
    excludeDomains: ["facebook.com", "instagram.com"],
  };
  if (includeText?.length) body.includeText = includeText;
  if (excludeText?.length) body.excludeText = excludeText;

  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    console.error(`[Exa] /search failed for ${label}:`, res.status, await res.text());
    return { label, answer: "", citations: [], costDollars: 0 };
  }

  const data = await res.json();
  const results = data.results || [];

  // Build citations from search results — prefer Exa's native r.image over regex extraction
  const citations: ExaCitation[] = results.map(
    (r: any, i: number) => {
      // Exa extras.imageLinks: additional images per result (field location may vary)
      const extraImages: string[] = [];
      const rawExtras = r.extras?.imageLinks || r.extrasImageLinks;
      if (Array.isArray(rawExtras)) {
        for (const img of rawExtras) {
          const imgUrl = typeof img === "string" ? img : img?.url;
          if (imgUrl && typeof imgUrl === "string") extraImages.push(imgUrl);
        }
      }
      return {
        citIndex: citIndexStart + i,
        text: [(r.text || "").slice(0, 5000), ...(r.highlights || [])].join("\n"),
        url: r.url || "",
        title: r.title || "",
        author: r.author || null,
        publishedDate: r.publishedDate || null,
        imageUrl: r.image || extractImageUrl(r.text) || null,
        extraImageUrls: extraImages.length > 0 ? extraImages : undefined,
      };
    }
  );

  // Build answer from page text snippets + highlights
  const snippets = results
    .map((r: any, i: number) => {
      // Truncate each page to keep prompt reasonable
      const text = (r.text || "").slice(0, 5000);
      // Highlights are key excerpts Exa identified as most relevant to the query
      const highlights = (r.highlights || []) as string[];
      const highlightBlock = highlights.length > 0
        ? `\n[Key excerpts]:\n${highlights.map((h: string) => `• ${h}`).join("\n")}`
        : "";
      return `[Source: "${r.title}" — ${r.url}]${highlightBlock}\n${text}`;
    })
    .join("\n\n---\n\n");

  const nativeImgCount = results.filter((r: any) => r.image).length;
  const citImgCount = citations.filter(c => c.imageUrl).length;
  const extraImgCount = citations.reduce((sum, c) => sum + (c.extraImageUrls?.length || 0), 0);
  if (citImgCount > 0 || extraImgCount > 0) {
    console.log(`[Exa] ${label}: ${nativeImgCount} native (r.image) + ${citImgCount - nativeImgCount} regex images + ${extraImgCount} extras from ${results.length} results`);
  }
  console.log(`[Exa] ${label}: ${results.length} results${includeText ? ` (includeText: ${includeText.join(", ")})` : ""}`);

  return {
    label,
    answer: snippets,
    citations,
    costDollars: data.costDollars?.total || 0,
  };
}

class RecitationError extends Error {
  constructor() { super("RECITATION"); this.name = "RecitationError"; }
}

// ── Wikipedia / Wikimedia Commons image search ──────────────────────
// Check if a Wikipedia page title is relevant to the search query
function isRelevantWikiResult(pageTitle: string, query: string): boolean {
  const titleLower = pageTitle.toLowerCase();
  const queryLower = query.toLowerCase();

  // First try: entire cleaned query as substring (e.g., "pete rango" in title)
  const cleanQuery = queryLower
    .replace(/\b(musician|artist|band|song|album|music|producer|track)\b/g, "")
    .trim();
  if (cleanQuery && titleLower.includes(cleanQuery)) return true;

  // Fallback: ALL significant words must appear (fixes "Pete Townshend" matching "Pete Rango musician")
  const stopWords = new Set(["the", "a", "an", "of", "by", "in", "at", "for",
    "and", "or", "to", "musician", "artist", "band", "song", "album", "music",
    "producer", "track"]);
  const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w));
  return queryWords.length > 0 && queryWords.every(word => titleLower.includes(word));
}

// Reject known bad image patterns from Wikipedia/Commons
function isGarbageImage(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes(".pdf") ||
    lower.includes(".djvu") ||
    lower.includes(".svg") ||
    lower.includes("flag_of_") ||
    lower.includes("coat_of_arms") ||
    lower.includes("coat_of_") ||
    lower.includes("map_of_") ||
    lower.includes("us_navy") ||
    lower.includes("no-image") ||
    lower.includes("no_image") ||
    lower.includes("placeholder") ||
    lower.includes("icon") ||
    lower.includes("logo") ||
    lower.includes("symbol") ||
    lower.includes("question_mark") ||
    lower.includes("blank") ||
    lower.includes("dummy") ||
    lower.includes("spacer") ||
    lower.includes("1x1") ||
    lower.includes("revslider") ||
    lower.includes("/plugins/") ||
    lower.includes("2a96cbd8b46e442fc41c2b86b821562f") || // Last.fm default placeholder
    lower.includes("mdpi.com/files") ||
    lower.includes("ams.org/images") ||
    lower.includes("govinfo.gov") ||
    lower.includes("big_cover-") ||
    lower.includes("monument")
  );
}

// ── Validate that a URL points to an actual image (not a page URL) ────
function isActualImageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  // Check for image file extensions
  if (/\.(jpg|jpeg|png|webp|gif)(\?|#|$)/i.test(lower)) return true;
  // Check for known image CDN hostnames (always serve images regardless of extension)
  const imageCDNs = [
    "upload.wikimedia.org",
    "i.scdn.co",
    "mosaic.scdn.co",
    "i.imgur.com",
    "yt3.ggpht.com",
    "yt3.googleusercontent.com",
    "lh3.googleusercontent.com",
    "images.genius.com",
    "static.wikia.nocookie.net",
    "lastfm.freetls.fastly.net",
    "cdns-images.dzcdn.net",
    "e-cdns-images.dzcdn.net",
    "img.discogs.com",
    "media.pitchfork.com",
    "f4.bcbits.com",
    "pbs.twimg.com",
  ];
  try {
    const hostname = new URL(url).hostname;
    return imageCDNs.some(cdn => hostname === cdn || hostname.endsWith(`.${cdn}`));
  } catch {
    return false;
  }
}

// Each nugget owns a contiguous window of Exa citIndex values. Search
// call sites must derive their citIndexStart from CITATION_GROUP below —
// not from the literal 10 — so the grouping stays consistent with
// articleImageCandidates.
const CITATION_GROUP_SIZE = 10;
// Number of nuggets streamed per SSE response (artist, track|context, discovery).
const NUGGET_COUNT = 3;
const CITATION_GROUP = {
  ARTIST: 0,
  TRACK: CITATION_GROUP_SIZE,
  DISCOVERY: CITATION_GROUP_SIZE * 2,
} as const;

// Canonical voice + non-negotiable writing rules. Shared by all three Writer
// prompts (batch-curated, batch-direct, SSE per-nugget). Having one source
// of truth for the voice/rules prevents silent drift between the paths —
// previously a tone change would need to be mirrored manually in three
// places and often wasn't.
//
// Path-specific extras (e.g. "Prefer birthplace" for the direct path, where
// no curated origin is available) are appended as rules 9+ via the `extras`
// argument.
type WriterRule = string | ((artist: string) => string);

const WRITER_BASE_RULES: WriterRule[] = CONSTITUTION_WRITER_RULES;

function buildWriterNonNegotiables(artist: string, extras: string[] = []): string {
  const renderRule = (r: WriterRule) => typeof r === "function" ? r(artist) : r;
  const base = WRITER_BASE_RULES.map((r, i) => `${i + 1}. ${renderRule(r)}`).join("\n");
  const extraBlock = extras.length
    ? "\n" + extras.map((e, i) => `${WRITER_BASE_RULES.length + 1 + i}. ${e}`).join("\n")
    : "";
  return `WRITING RULES — NON-NEGOTIABLE:\n${base}${extraBlock}`;
}

// Exa citation images a nugget could fall back to: its own citation group
// first, then any other. Filtering for use and identity happens in
// pickVerifiedArticleImage.
function articleImageCandidates(nuggetIndex: number, exaCitationsStrict: ExaCitation[]): string[] {
  const groupStart = nuggetIndex * CITATION_GROUP_SIZE;
  const groupEnd = groupStart + CITATION_GROUP_SIZE;
  const usable = (c: ExaCitation) => !!c.imageUrl && !isGarbageImage(c.imageUrl) && isActualImageUrl(c.imageUrl);
  const own = exaCitationsStrict.filter((c) => c.citIndex >= groupStart && c.citIndex < groupEnd && usable(c));
  const rest = exaCitationsStrict.filter((c) => !own.includes(c) && usable(c));
  return [...own, ...rest].map((c) => c.imageUrl!.trim());
}

/**
 * Does `candidate` show the same person as `reference` (the artist's
 * streaming-service photo)? Article images fall back under the artist's
 * name, and an article that mentions the artist often leads with someone
 * else. Any failure reads as "no".
 */
async function showsSamePerson(artist: string, reference: ImageData, candidate: ImageData): Promise<boolean> {
  const res = await geminiGenerate(MODELS.fast, {
    contents: [{
      role: "user",
      parts: [
        { text: `Image 1 is a photo of the musician ${artist}. Does image 2 clearly show that same person? Answer false for other people, a crowd where they cannot be identified, artwork, flyers, logos or text. Reply only with JSON: {"same": true} or {"same": false}` },
        { inlineData: { mimeType: reference.mimeType, data: reference.base64 } },
        { inlineData: { mimeType: candidate.mimeType, data: candidate.base64 } },
      ],
    }],
    generationConfig: { temperature: 0, maxOutputTokens: 20, responseMimeType: "application/json" },
  }, { timeoutMs: 5000 });
  if (!res.ok) return false;
  const data = await res.json();
  try {
    return JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").same === true;
  } catch {
    return false;
  }
}

// ── Word-boundary matching helper ─────────────────────────────────────
// Uses regex \b to prevent "pete" matching inside "peter" or "cornelia" matching "Cornelia Murr"
function wordBoundaryMatch(haystack: string, needle: string): boolean {
  try {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`).test(haystack);
  } catch {
    return haystack.includes(needle);
  }
}

// ── Filter Exa citations by relevance ─────────────────────────────────
// Two-level filtering:
//   "strict" = artist name must appear (for images + external links — avoids wrong-person contamination)
//   "loose"  = artist OR title may appear (for prompt context — wider but still filtered)
function citationMentionsArtistStrict(c: ExaCitation, artistLower: string): boolean {
  const hay = `${c.title} ${c.url} ${c.author || ""}`.toLowerCase();
  // Strict: require the FULL artist name as a unit — "pete rango" must appear, not just "pete" + "rango" separately
  // This prevents "Pete Rock", "Pete Atkin", "Cornelia Murr" from matching
  if (wordBoundaryMatch(hay, artistLower)) return true;
  // Also check URL slug variants: "peterango" (concatenated), "pete-rango" (hyphenated)
  const slug = artistLower.replace(/\s+/g, "");
  const hyphenated = artistLower.replace(/\s+/g, "-");
  return hay.includes(slug) || hay.includes(hyphenated);
}

function citationMentionsArtistLoose(c: ExaCitation, artistLower: string, titleLower: string, artistWords: string[]): boolean {
  const hay = `${c.title} ${c.url} ${c.author || ""}`.toLowerCase();
  // Full name match
  if (wordBoundaryMatch(hay, artistLower)) return true;
  // Title match
  if (wordBoundaryMatch(hay, titleLower)) return true;
  // Individual word fallback (only for loose mode)
  return artistWords.length >= 2 && artistWords.every(w => wordBoundaryMatch(hay, w));
}

function filterRelevantCitations(
  citations: ExaCitation[], artist: string, title: string,
  mode: "strict" | "loose" = "loose"
): ExaCitation[] {
  const artistLower = artist.toLowerCase();
  const titleLower = title.toLowerCase();
  const artistWords = artistLower.split(/\s+/).filter(w => w.length > 2);

  if (mode === "strict") {
    // STRICT: require FULL artist name — no individual word fallback
    // This prevents "Pete Rock" (matches "pete" but not "pete rango"),
    // "Cornelia Murr" (matches "cornelia" but not "jamee cornelia"), etc.
    const artistOnly = citations.filter(c => citationMentionsArtistStrict(c, artistLower));
    return artistOnly.length > 0 ? artistOnly : [];
  }

  // Loose mode: artist OR title match (used for prompt context to Gemini)
  const relevant = citations.filter(c =>
    citationMentionsArtistLoose(c, artistLower, titleLower, artistWords)
  );

  // If filtering removes everything, return originals (some context is better than none)
  return relevant.length > 0 ? relevant : citations;
}

// ── Fetch image as base64 for multimodal Gemini input ────────────────
async function fetchImageAsBase64(url: string): Promise<{ mimeType: string; base64: string } | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const contentType = res.headers.get("content-type") || "";
    const validTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    const mimeType = validTypes.find(t => contentType.includes(t));
    if (!mimeType) return null;

    const buf = await res.arrayBuffer();
    // Skip tiny images (<5KB, likely icons) and huge ones (>500KB)
    if (buf.byteLength < 5000 || buf.byteLength > 500_000) return null;

    const bytes = new Uint8Array(buf);
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    const base64 = btoa(chunks.join(""));
    return { mimeType, base64 };
  } catch {
    return null;
  }
}

// ── Prepare image candidates from Exa citations ─────────────────────
async function prepareImageCandidates(
  citations: ExaCitation[],
  artist?: string,
  spotifyArtistImageUrl?: string,
): Promise<ImageCandidate[]> {
  const groups: { name: "artist" | "track" | "discovery"; prefix: string; start: number; end: number }[] = [
    { name: "artist", prefix: "A", start: 0, end: 10 },
    { name: "track", prefix: "T", start: 10, end: 20 },
    { name: "discovery", prefix: "D", start: 20, end: 30 },
  ];

  const tasks: { label: string; group: "artist" | "track" | "discovery"; cit: ExaCitation }[] = [];

  for (const g of groups) {
    const groupCits = citations.filter(c =>
      c.citIndex >= g.start && c.citIndex < g.end &&
      c.imageUrl && !isGarbageImage(c.imageUrl)
    );
    // Take max 3 per group from primary imageUrl
    let count = 0;
    for (let i = 0; i < Math.min(3, groupCits.length); i++) {
      tasks.push({
        label: `IMG-${g.prefix}${count + 1}`,
        group: g.name,
        cit: groupCits[i],
      });
      count++;
    }
    // Fill remaining slots from extraImageUrls (Exa extras.imageLinks)
    if (count < 3) {
      const allGroupCits = citations.filter(c => c.citIndex >= g.start && c.citIndex < g.end);
      for (const c of allGroupCits) {
        if (count >= 3) break;
        for (const extraUrl of (c.extraImageUrls || [])) {
          if (count >= 3) break;
          if (!isGarbageImage(extraUrl)) {
            tasks.push({
              label: `IMG-${g.prefix}${count + 1}`,
              group: g.name,
              cit: { ...c, imageUrl: extraUrl },
            });
            count++;
          }
        }
      }
    }
  }

  // Start Spotify image fetch in parallel with Exa images (not sequentially after)
  const spotifyImagePromise = spotifyArtistImageUrl
    ? fetchImageAsBase64(spotifyArtistImageUrl).catch(() => null)
    : Promise.resolve(null);

  if (tasks.length === 0 && !spotifyArtistImageUrl) return [];

  const [exaResults, spotifyImgData] = await Promise.all([
    tasks.length > 0
      ? Promise.allSettled(
          tasks.map(async (t) => {
            const imgData = await fetchImageAsBase64(t.cit.imageUrl!);
            if (!imgData) return null;
            return {
              label: t.label,
              group: t.group,
              mimeType: imgData.mimeType,
              base64: imgData.base64,
              sourceUrl: t.cit.imageUrl!,
              citIndex: t.cit.citIndex,
              citTitle: t.cit.title,
            } as ImageCandidate;
          })
        )
      : Promise.resolve([] as PromiseSettledResult<ImageCandidate | null>[]),
    spotifyImagePromise,
  ]);

  const candidates = exaResults
    .filter((r): r is PromiseFulfilledResult<ImageCandidate | null> => r.status === "fulfilled")
    .map(r => r.value)
    .filter((c): c is ImageCandidate => c !== null);

  // Inject Spotify artist image as IMG-A0 (guaranteed-relevant artist image)
  if (spotifyImgData) {
    candidates.unshift({
      label: "IMG-A0",
      group: "artist",
      mimeType: spotifyImgData.mimeType,
      base64: spotifyImgData.base64,
      sourceUrl: spotifyArtistImageUrl!,
      citIndex: -1,
      citTitle: `${artist || "Artist"} (Spotify artist photo)`,
    });
    console.log(`[ImagePrep] Injected Spotify artist image as IMG-A0`);
  }

  // Cross-group sharing: if a group has 0 candidates, borrow from groups with surplus.
  // This handles indie artists where track/discovery searches return no images but artist search is rich.
  const groupCounts = { artist: 0, track: 0, discovery: 0 };
  for (const c of candidates) groupCounts[c.group]++;
  const emptyGroups = (["artist", "track", "discovery"] as const).filter(g => groupCounts[g] === 0);
  if (emptyGroups.length > 0 && candidates.length > 0) {
    // Find donor images: candidates from groups with > 1 image (keep at least 1 for the donor group)
    const donors = candidates.filter(c => groupCounts[c.group] > 1);
    for (const emptyGroup of emptyGroups) {
      const donor = donors.shift();
      if (!donor) break;
      const prefix = emptyGroup === "artist" ? "A" : emptyGroup === "track" ? "T" : "D";
      candidates.push({
        ...donor,
        label: `IMG-${prefix}1`,
        group: emptyGroup,
      });
      groupCounts[donor.group]--;
      groupCounts[emptyGroup]++;
      console.log(`[ImagePrep] Cross-group: shared ${donor.label} (${donor.group}) → IMG-${prefix}1 (${emptyGroup})`);
    }
    // If no surplus donors, duplicate from any group that has images (artist photos work for all nuggets)
    for (const emptyGroup of emptyGroups) {
      if (groupCounts[emptyGroup] > 0) continue;
      const anyCandidate = candidates.find(c => c.group !== emptyGroup);
      if (anyCandidate) {
        const prefix = emptyGroup === "artist" ? "A" : emptyGroup === "track" ? "T" : "D";
        candidates.push({
          ...anyCandidate,
          label: `IMG-${prefix}1`,
          group: emptyGroup,
        });
        groupCounts[emptyGroup]++;
        console.log(`[ImagePrep] Cross-group (dup): copied ${anyCandidate.label} → IMG-${prefix}1 (${emptyGroup})`);
      }
    }
  }

  // Cap at 5 total candidates to limit multimodal payload size (base64 images inflate Gemini requests)
  // Strategy: keep IMG-A0 (Spotify) first, then fill remaining 4 slots by priority from all candidates.
  if (candidates.length > 5) {
    const a0 = candidates.find(c => c.label === "IMG-A0");
    const rest = candidates.filter(c => c !== a0);
    // Prioritize: 1 per group first (round-robin), then fill remaining from any group
    const seen = new Set<string>();
    const prioritized: ImageCandidate[] = [];
    // Round 1: one from each group (ensures diversity)
    for (const group of ["artist", "track", "discovery"] as const) {
      const pick = rest.find(c => c.group === group && !seen.has(c.label));
      if (pick) { prioritized.push(pick); seen.add(pick.label); }
    }
    // Round 2: fill remaining from any group
    for (const c of rest) {
      if (!seen.has(c.label)) { prioritized.push(c); seen.add(c.label); }
    }
    const capped = a0 ? [a0, ...prioritized.slice(0, 4)] : prioritized.slice(0, 5);
    candidates.length = 0;
    candidates.push(...capped);
    console.log(`[ImagePrep] Capped from ${tasks.length} to ${candidates.length} candidates to reduce payload`);
  }

  console.log(`[ImagePrep] Final ${candidates.length}/${tasks.length} candidate images (${candidates.filter(c => c.group === "artist").length}A/${candidates.filter(c => c.group === "track").length}T/${candidates.filter(c => c.group === "discovery").length}D)`);
  return candidates;
}

// ── Build multimodal parts for Gemini (text + inline images) ─────────
function buildMultimodalParts(
  prompt: string,
  imageCandidates?: ImageCandidate[],
): any[] {
  if (!imageCandidates || imageCandidates.length === 0) {
    return [{ text: prompt }];
  }

  const parts: any[] = [{ text: prompt }];
  parts.push({ text: "\n\n--- IMAGE CANDIDATES (visually inspect each) ---" });

  for (const img of imageCandidates) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    });
    parts.push({ text: `[${img.label}] from "${img.citTitle}" (CIT ${img.citIndex})` });
  }

  parts.push({ text: "--- END IMAGE CANDIDATES ---" });
  return parts;
}

// Primary: Wikipedia search → lead image of top result (with relevance check)
async function searchWikipediaImage(query: string): Promise<{ url: string; title: string } | null> {
  try {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrsearch", query);
    url.searchParams.set("gsrlimit", "3"); // Get top 3 for better matching
    url.searchParams.set("prop", "pageimages");
    url.searchParams.set("piprop", "thumbnail");
    url.searchParams.set("pithumbsize", "500");
    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");

    const res = await fetch(url.toString());
    if (!res.ok) return null;
    const data = await res.json();
    const pages = data.query?.pages;
    if (!pages) return null;

    // Check each result for relevance
    for (const page of Object.values(pages) as any[]) {
      const thumb = page?.thumbnail?.source;
      if (!thumb) continue;
      if (isGarbageImage(thumb)) continue;
      if (!isRelevantWikiResult(page.title || "", query)) continue;
      return { url: thumb, title: page.title || query };
    }
    return null;
  } catch {
    return null;
  }
}

// Fallback: Wikimedia Commons direct file search (with relevance check)
async function searchCommonsImage(query: string): Promise<{ url: string; title: string } | null> {
  try {
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrnamespace", "6");
    url.searchParams.set("gsrsearch", query);
    url.searchParams.set("gsrlimit", "3");
    url.searchParams.set("prop", "imageinfo");
    url.searchParams.set("iiprop", "url");
    url.searchParams.set("iiurlwidth", "500");
    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");

    const res = await fetch(url.toString());
    if (!res.ok) return null;
    const data = await res.json();
    const pages = data.query?.pages;
    if (!pages) return null;

    for (const page of Object.values(pages) as any[]) {
      const thumbUrl = page?.imageinfo?.[0]?.thumburl || page?.imageinfo?.[0]?.url;
      if (!thumbUrl) continue;
      if (isGarbageImage(thumbUrl)) continue;
      // Commons file titles often contain the subject
      if (!isRelevantWikiResult(page.title || "", query)) continue;
      return { url: thumbUrl, title: page.title || query };
    }
    return null;
  } catch {
    return null;
  }
}

// Resolve image for a single nugget's search query
async function resolveNuggetImage(query: string): Promise<{ url: string; title: string } | null> {
  // Fire both in parallel for lower latency. Wikipedia is preferred; Commons is fallback only.
  const [wikiResult, commonsResult] = await Promise.allSettled([
    searchWikipediaImage(query),
    searchCommonsImage(query),
  ]);
  const wiki = wikiResult.status === "fulfilled" ? wikiResult.value : null;
  if (wiki) return wiki;
  const commons = commonsResult.status === "fulfilled" ? commonsResult.value : null;
  if (commons) return commons;
  return null;
}

/**
 * Pick one image for a nugget, most specific first:
 *   1. the subject the Writer named in imageSearchQuery (a person, place,
 *      building, ensemble…) when it isn't the artist — e.g. "Tottenham House"
 *   2. the cited article's own image (usually a generic band photo)
 *   3. a Wikipedia search on a non-subject query (e.g. "Radiohead musician")
 *   4. the artist's own photo
 * Only a subject image keeps the Writer's caption; fallbacks are captioned
 * with the artist so a generic photo never claims to show the subject.
 */
async function resolveStreamedNuggetImage(
  // deno-lint-ignore no-explicit-any
  n: any,
  opts: {
    artist: string;
    citationGroup: number;
    exaCitationsStrict: ExaCitation[];
    usedImageUrls: Set<string>;
    artistImageUrl?: string;
    /** The artist photo as image data, fetched once per request. */
    artistReference: () => Promise<ImageData | null>;
  },
): Promise<void> {
  if (n._resolvedImageUrl) return;
  const { artist, usedImageUrls } = opts;
  const take = (url: string, title: string) => {
    n._resolvedImageUrl = url;
    n._resolvedImageTitle = title;
    usedImageUrls.add(url);
  };

  // Only a subject the card itself names (see copyNamesImageSubject).
  const namedSubject = isSubjectImageQuery(n.imageSearchQuery, artist)
    && copyNamesImageSubject(n.imageSearchQuery, `${n.headline ?? ""} ${n.text ?? ""}`);
  if (isSubjectImageQuery(n.imageSearchQuery, artist) && !namedSubject) {
    console.log(`[Image] Dropping subject "${n.imageSearchQuery}" — not named in the nugget copy`);
  }
  if (namedSubject) {
    try {
      const subject = await resolveNuggetImage(n.imageSearchQuery);
      if (subject && !usedImageUrls.has(subject.url)) {
        take(subject.url, subject.title);
        return;
      }
    } catch { /* fall through to generic images */ }
  }

  // Article images are captioned as the artist, so each must load and
  // actually show the artist (no Cherele captioned "Pete Rango", no 404s).
  const articleImage = await pickVerifiedArticleImage(
    articleImageCandidates(opts.citationGroup, opts.exaCitationsStrict),
    usedImageUrls,
    {
      fetchImage: fetchImageAsBase64,
      samePerson: (reference, candidate) => showsSamePerson(artist, reference, candidate),
      reference: await opts.artistReference(),
    },
  );
  if (articleImage) take(articleImage, artist);
  let picked = !!articleImage;
  if (!picked && isUsableImageQuery(n.imageSearchQuery) && !isSubjectImageQuery(n.imageSearchQuery, artist)) {
    try {
      const wiki = await resolveNuggetImage(n.imageSearchQuery);
      if (wiki && !usedImageUrls.has(wiki.url)) { take(wiki.url, wiki.title); picked = true; }
    } catch { /* stream without image */ }
  }
  if (!picked && opts.artistImageUrl && mayReuseArtistPhoto(n.kind, opts.artistImageUrl, usedImageUrls)) {
    // Artist nuggets may repeat the artist photo. Others leave the image
    // empty once it's on screen, and the client shows the track's cover.
    take(opts.artistImageUrl, artist);
    picked = true;
  }
  if (picked) n.imageCaption = artist;
}

// ── Tier configuration ──────────────────────────────────────────────
type Tier = "casual" | "curious" | "nerd";

const TIER_CONFIG: Record<Tier, {
  tone: string;
  assumedKnowledge: string;
  artistFocus: string;
  trackFocus: string;
  discoveryFocus: string;
  sourceExpectation: string;
  model: string;
  temperature: number;
}> = {
  casual: {
    tone: "You're an excited friend who just found something cool. One vivid detail, simple language, genuine surprise. The listener should think 'no way, really?' Never summarize — reveal.",
    assumedKnowledge: "The listener knows the artist's name but not much else. Give them the one story that will make them see this artist differently — don't recap the Wikipedia intro.",
    artistFocus: "Pick whichever of these this artist's research actually supports most vividly: a human origin story, a memorable personality moment, a relatable struggle or triumph, a surprising personal detail, a formative scene or city, a first-gig or first-recording story. Choose the angle that makes them feel like a real person. If none of those have specific citations, REDUCE THE COUNT (but always keep at least 1 nugget — grounded in catalog data or the clearest verifiable anchor you have) — never write a nugget ABOUT the absence of information (no 'the mystery is the story', no 'artist without a past', no 'blank slate').",
    trackFocus: "Pick the angle the research actually rewards: the origin story of the song, a key decision someone made, what almost went differently, what was happening in the artist's life when it was written, a specific collaborator's role. Prioritize real specific people and moments. If track-level details are thin, pivot to the artist's creative context — but never describe the track's 'sound' or 'mood' in place of a real story, and never write ABOUT the absence of track info. If nothing specific exists, skip this slot entirely.",
    discoveryFocus: "Recommend one artist they can play RIGHT NOW. The connection must be real and nameable — shared producer, shared label, shared sample, shared scene or city, confirmed influence. 'Similar vibe' is forbidden. Lead with excitement, then name the concrete link. If you don't have a producer/sample link, fall back to a same-scene or same-label connection — those are real links too. Recommended artist must exist on Spotify. If NO concrete connection can be named, SKIP this slot — do not write a nugget explaining why you can't recommend someone.",
    sourceExpectation: "Wikipedia, mainstream music press (Rolling Stone, NME, Billboard), YouTube interviews, music documentaries.",
    model: MODELS.fast,
    temperature: 1.0,
  },
  curious: {
    tone: "You're the friend who's been down the rabbit hole. Backstory, tensions, specific moments. Go one layer past what Google would tell you. The reader should feel like they're getting insider knowledge, not a Wikipedia recap.",
    assumedKnowledge: "The listener has some music knowledge. Don't reintroduce the artist — they want the backstory, the tensions, and the specific moments that shaped things, not a biography summary.",
    artistFocus: "Pick the angle this artist's research actually supports best: a career turning point, a creative evolution, an artistic philosophy that shaped their sound, a defining tension or collaboration, a named decision that changed their trajectory. Name specific people and moments when they exist in the research. When specific people aren't in the research, pivot to scene, label, regional movement, or release-history context — also backed by citations. Never paraphrase a guess as fact. If no angle has concrete support, REDUCE THE COUNT (but always keep at least 1 nugget — grounded in catalog data or the clearest verifiable anchor you have) — never philosophize about the artist being 'mysterious' or 'a blank slate'.",
    trackFocus: "The origin story of this track — who made it, where, what almost went differently. Name key collaborators, the studio or setup, the decision or accident that shaped the final version. Prioritize 'almost didn't happen' moments over general career context. If track-level specifics aren't in the research, pivot to the artist's broader creative moment around the song — but don't invent session details, and don't write ABOUT the absence of track info. Skip the slot if nothing specific exists.",
    discoveryFocus: "Recommend an artist with a genuine thread connecting them. Palette of real links: shared producer, confirmed influence, sample source, label family, session-player overlap, same scene, same city, same micro-genre movement. Pick the most surprising one the research supports. 'Similar vibe' is forbidden. Be specific about the connection and opinionated about where to start. If NO concrete link can be named, SKIP this slot rather than explaining why no recommendation is possible.",
    sourceExpectation: "Pitchfork, Rolling Stone deeper features, AllMusic, quality podcast interviews (Zane Lowe, Broken Record, Song Exploder, Rolling Stone Music Now).",
    model: MODELS.fast,
    temperature: 0.9,
  },
  nerd: {
    tone: "You're the friend with the reference library. Technical precision, obscure connections, specifics. Skip all setup — go straight to the revelation. The reader should feel smarter after reading this, not just more informed.",
    assumedKnowledge: "The listener knows this artist's full catalog and their genre/era. Skip biography entirely — go to the technical, historical, or analytical layer that rewards real knowledge.",
    artistFocus: "Find the nerd-worthy angle this artist's research actually rewards. Palette (no priority order): sample archaeology, session-credit webs, micro-genre lineage, label and scene geography, named collaborators on specific records, studio or mix decisions, influence chains traced to named records, the artist's own words about a technical choice, specific gear when it's load-bearing to their sound. Pick whichever is most surprising AND most specific for THIS artist — don't default to gear or recording technique just because those read as 'technical.' A gear fact is only a nerd fact if it's surprising; a Nardwuar-style session-credit connection or a micro-genre ancestor is often more interesting than naming a preamp. Never invent gear, engineers, or studios — a nerd shifts registers when the research thins, it doesn't fabricate. If you cannot land a specific, verifiable angle for this slot, REDUCE THE COUNT (but always keep at least 1 nugget — grounded in catalog data or the clearest verifiable anchor you have) — never write a nugget ABOUT the absence of information.",
    trackFocus: "Find the nerd-worthy angle about how this specific track was made. Palette: production technique, harmonic or rhythmic analysis, specific take or edit decisions, named track collaborators, sample sources, the specific moment in the mix that rewards careful listening, the studio or room, a technical accident that stayed in. Pick the angle the research actually supports best — don't default to production-tech just because it sounds nerd-coded. If the research has no track-level specifics, pivot to a nerd-worthy fact about the artist's approach around this record, rather than inventing a gear chain.",
    discoveryFocus: "Connect them to something they haven't found yet. Palette: shared session player, shared engineer, sample source, confirmed influence, micro-genre ancestor, label family, scene crossover, producer's other work. Pick the most obscure verifiable link — the one that makes a real fan say 'how did I not know this?' — not the most technical-sounding. Be precise and opinionated: name the specific record to start with.",
    sourceExpectation: "Sound on Sound, Tape Op, Recording magazine, Discogs, MusicBrainz, academic music journals, specific Reddit communities (r/indieheads, r/LetsTalkMusic, r/audiophile), Resident Advisor (for electronic), gear wikis.",
    model: MODELS.pro,
    temperature: 0.8,
  },
};

// ── Thematic angle pools (tier + listen-count gated) ─────────────────
interface AngleDef {
  name: string;
  minListen: number;          // earliest listen count where this angle appears
  tiers: Set<Tier>;           // which tiers include this angle
}

const ANGLE_POOL: AngleDef[] = [
  // Available from first listen
  { name: "personal stories",           minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "cultural impact",            minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "live performances",          minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "collaborations",             minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "lyrical meaning",            minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "chart performance",          minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "music video creation",       minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  { name: "historical context",         minListen: 1, tiers: new Set(["casual", "curious", "nerd"]) },
  // Unlock at listen 2 for casual/curious, always available for nerd
  { name: "recording sessions",         minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "production techniques",      minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "instrument choices",         minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "critical reception",         minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "samples and influences",     minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "fan theories",               minListen: 2, tiers: new Set(["curious", "nerd"]) },
  { name: "session musicians",          minListen: 2, tiers: new Set(["nerd"]) },
  // Deep cuts — unlock at listen 3 for curious, always available for nerd
  { name: "harmonic and rhythmic analysis", minListen: 3, tiers: new Set(["nerd"]) },
  { name: "signal chain and gear",      minListen: 3, tiers: new Set(["nerd"]) },
  { name: "micro-genre lineage",        minListen: 3, tiers: new Set(["nerd"]) },
  { name: "mixing and mastering",       minListen: 3, tiers: new Set(["nerd"]) },
];

function pickAngles(tier: Tier, listenCount: number, count = 2): string[] {
  // Nerd tier gets everything unlocked regardless of listen count
  const eligible = ANGLE_POOL.filter((a) =>
    a.tiers.has(tier) && (tier === "nerd" || listenCount >= a.minListen)
  );
  // Shuffle and pick
  const shuffled = eligible.sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count).map((a) => a.name);
}

// ── Check if artist search results mention a specific track ──────────
function trackMentionedInResults(results: ExaAnswer, trackTitle: string): boolean {
  if (!results.answer) return false;
  const titleLower = trackTitle.toLowerCase();
  // Skip very short titles (3 chars or less) — too many false positives
  if (titleLower.length <= 3) return false;
  return wordBoundaryMatch(results.answer.toLowerCase(), titleLower);
}

// ── Exa question builder ─────────────────────────────────────────────
function buildExaQuestions(
  artist: string,
  title: string,
  album: string | undefined,
  tier: Tier,
  angles: string[],
): { artistQ: string; trackQ: string; discoveryQ: string } {
  const cfg = TIER_CONFIG[tier];
  const albumCtx = album ? ` from the album "${album}"` : "";
  const angleStr = angles.join(", ");

  return {
    artistQ: `"${artist}" music artist${albumCtx}: ${cfg.artistFocus} Focus on: ${angleStr}.`,
    trackQ: `"${title}" by "${artist}" music artist (NOT cover, NOT remix, NOT video game, specifically the song by "${artist}")${albumCtx}: ${cfg.trackFocus} Focus on: ${angleStr}.`,
    discoveryQ: `Musicians with similar sound to "${artist}"${albumCtx}: ${cfg.discoveryFocus}`,
  };
}

// Build a broader 2nd artist search query (different from the tier-specific first search)
function buildBroadArtistQuery(artist: string): string {
  return `"${artist}" music interview OR profile OR feature OR review`;
}

// ── Build citation-indexed context for Gemini prompt ─────────────────
function buildExaPromptContext(
  answers: ExaAnswer[],
  artist?: string,
  title?: string,
  album?: string,
  spotifyInfo?: SpotifyArtistInfo | null,
): {
  context: string;
  allCitations: ExaCitation[];
} {
  const allCitations: ExaCitation[] = [];
  const parts: string[] = [];

  const artistLower = (artist || "").toLowerCase();
  const artistWords = artistLower.split(/\s+/).filter(w => w.length > 2);

  // Build known discography for cross-validation (prevents wrong-artist contamination)
  const knownAlbums = (spotifyInfo?.albumNames || []).map(a => a.toLowerCase()).filter(a => a.length > 3);
  const knownTracks = (spotifyInfo?.topTrackNames || []).map(t => t.toLowerCase()).filter(t => t.length > 3);
  const albumLower = album?.toLowerCase();
  const titleLower = (title || "").toLowerCase();
  // Cross-check triggers with ANY known discography data, not just large catalogs
  const canValidateDiscography = knownAlbums.length > 0 || knownTracks.length > 0;

  for (const a of answers) {
    if (!a.answer) continue;
    const answerLower = a.answer.toLowerCase();

    // Check if the Exa answer actually mentions the artist — if not, the answer
    // is likely about an unrelated person with a similar name or song title.
    // Skip irrelevant answers to prevent Gemini from using wrong-person data.
    if (artist && artistWords.length > 0) {
      const mentionsArtist = wordBoundaryMatch(answerLower, artistLower) ||
        (artistWords.length >= 2 && artistWords.every(w => wordBoundaryMatch(answerLower, w)));
      if (!mentionsArtist) {
        console.log(`[Exa] Skipping ${a.label} answer — does not mention "${artist}"`);
        continue;
      }
    }

    // Discography cross-check: if we have the correct artist's discography from Spotify,
    // verify the answer discusses the same artist (not a different artist with the same name).
    // Checks album name, track title, AND known discography from Spotify.
    if (canValidateDiscography && a.label.startsWith("artist")) {
      const mentionsRequestedAlbum = albumLower && albumLower.length > 3 && answerLower.includes(albumLower);
      const mentionsRequestedTitle = titleLower && titleLower.length > 3 && answerLower.includes(titleLower);
      const mentionsKnownWork =
        knownAlbums.some(alb => answerLower.includes(alb)) ||
        knownTracks.some(trk => answerLower.includes(trk));
      if (!mentionsRequestedAlbum && !mentionsRequestedTitle && !mentionsKnownWork) {
        console.log(`[Exa] Skipping ${a.label} answer — mentions "${artist}" but none of their known albums/tracks (possible name collision)`);
        continue;
      }
    }
    allCitations.push(...a.citations);
    parts.push(
      `[${a.label.toUpperCase()} RESEARCH]\n${a.answer}`
    );
  }

  // Include image URLs in citation list so Gemini can select them
  const citList = allCitations.map((c) => {
    let line = `[CIT ${c.citIndex}] "${c.title}"${c.author ? ` by ${c.author}` : ""} — ${c.url}`;
    if (c.imageUrl) {
      line += `\n  [IMG CIT ${c.citIndex}] ${c.imageUrl}`;
    }
    return line;
  }).join("\n");

  const context = parts.join("\n\n---\n\n") +
    "\n\n---\nSOURCE CITATIONS:\n" + citList;

  return { context, allCitations };
}

// ── Extract previously recommended artist names from headlines ────────
function extractPreviousDiscoveryArtists(headlines: string[]): string[] {
  const artists: string[] = [];
  for (const h of headlines) {
    // Match patterns like "you need to hear [Artist]", "check out [Artist]", etc.
    const patterns = [
      /(?:check out|explore|listen to|hear|try|meet|discover|dive into)\s+(?:the\s+)?(?:work of\s+)?(?:the\s+)?([A-Z][\w\s'.&-]+?)(?:\s*[,.'!?;—–-]|\s+(?:is|has|was|who|whose|crafts|creates|offers|shares|brings|excels|operates|for|and|if|they|to|—))/gi,
      /(?:you(?:'ll)?\s+(?:love|enjoy|dig|need))\s+(?:what\s+)?(?:the\s+)?([A-Z][\w\s'.&-]+?)(?:\s*[,.'!?;—–-]|\s+(?:did|does|has|was|is|'s))/gi,
      // "...what [Artist] did on..." or "...what [Artist]'s..."
      /what\s+([A-Z][\w\s'.&-]+?)(?:\s+did|\s+does|'s)/gi,
    ];
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(h)) !== null) {
        const name = match[1].trim();
        if (name.length > 2 && name.length < 50) {
          artists.push(name);
        }
      }
    }
  }
  return [...new Set(artists)];
}

// ── Research Curation Agent ────────────────────────────────────────────
// Agent 1: Extract verified facts from raw research. Handles disambiguation,
// cross-track contamination, origin accuracy. Produces a clean fact brief
// so the writer prompt can be short and focused on creative quality.
interface CuratedResearch {
  artistOrigin: string;
  artistBio: string;
  artistFacts: string[];
  trackFacts: string[];
  albumContext: string;
  keyCollaborators: string[];
  warningsForWriter: string[];
  storyArcs?: string[];
  connections?: string[];
}

async function curateResearch(
  artist: string,
  title: string,
  album: string | undefined,
  exaContext: string,
  transcriptContext: string,
  apiKey: string,
  spotifyInfo?: SpotifyArtistInfo | null,
): Promise<CuratedResearch> {
  const fallback: CuratedResearch = {
    artistOrigin: "unknown",
    artistBio: "",
    artistFacts: [],
    trackFacts: [],
    albumContext: "",
    keyCollaborators: [],
    warningsForWriter: ["Curation unavailable — writer should rely on its own knowledge"],
  };

  // Build discography context for artist disambiguation. The source may be
  // Spotify OR Apple Music depending on which service the user is on — the
  // generic "music catalog" phrasing keeps Gemini honest about origin.
  const discographySection = spotifyInfo && (spotifyInfo.albumNames.length > 0 || spotifyInfo.topTrackNames.length > 0)
    ? `\nVERIFIED DISCOGRAPHY (from music catalog — use this to identify the CORRECT "${artist}"):
${spotifyInfo.genres.length > 0 ? `Genres: ${spotifyInfo.genres.join(", ")}` : ""}
${spotifyInfo.albumNames.length > 0 ? `Albums/Singles: ${spotifyInfo.albumNames.join(", ")}` : ""}
${spotifyInfo.topTrackNames.length > 0 ? `Top tracks: ${spotifyInfo.topTrackNames.join(", ")}` : ""}
If sources discuss an artist named "${artist}" but with a DIFFERENT discography (different albums, different genre, different era), those facts are about a DIFFERENT artist with the same name. Exclude them and add a warning to warningsForWriter.\n`
    : "";

  const prompt = `You are a research analyst. Extract ALL verifiable facts from the sources below about the music artist "${artist}" and their song "${title}"${album ? ` from the album "${album}"` : ""}.

YOUR GOAL: Be EXHAUSTIVE. Extract every specific detail — names, dates, ages, places, quotes, numbers, credits, anecdotes. The writer downstream has NO access to these sources, so anything you skip is LOST. More detail = better nuggets.

CRITICAL: Preserve STORY ARCS, not just isolated facts. If a source says "he got kicked out of college, moved to Fort Myers, and discovered hip-hop production there" — extract the whole chain, not three separate bullets. The writer needs cause-and-effect to tell compelling stories.
${discographySection}
RULES:
1. "${artist}" is the primary artist. If a source clearly discusses a DIFFERENT person or a DIFFERENT artist with the same name (different discography, different genre), exclude those facts. But if a name is a plausible variation (e.g., "Pete RG" could be "Pete Rango"), INCLUDE the facts and note the name variation in warningsForWriter.
2. If a source reviews a DIFFERENT track by ${artist}, extract general artist biography, career details, creative philosophy, and collaborator info — just NOT that other track's specific sonic descriptions or genre labels.
3. If a source discusses a different album/project by the same artist, extract career facts, creative approach, and collaborator info — just NOT that project's specific recording details.
4. ORIGIN: When both a birthplace AND current city are mentioned, list the BIRTHPLACE as origin. "Grew up in Bogota" + "based in Richmond" → origin is Bogota, Colombia. Look carefully — origin info often appears in interview intros or "about" sections.
5. Do NOT fabricate. But DO extract every piece of real information: career milestones, collaborators, genre descriptions, interview quotes, personal background, creative philosophy, tour info, production credits, etc.
6. Include [CIT N] references to trace each fact back to its source.

EXTRACTION CHECKLIST — actively look for and include each of these when present:
- Specific people mentioned BY NAME (producers, engineers, collaborators, mentors, teachers, family)
- Direct quotes from interviews (exact wording in quotation marks) — INCLUDE who said it, when, and why
- Numbers: ages, years, chart positions, stream counts, award counts, dollar amounts
- Specific places: studios, cities, venues, labels
- Anecdotes: origin stories behind specific songs, "almost didn't happen" moments, creative accidents
- Story arcs: cause-and-effect chains (e.g., "got kicked out → moved to X → discovered Y"), turning points, before/after moments
- Relationships between artists: who worked with whom, who influenced whom, real collaborations
- Track-specific production details: who played what instrument, where it was recorded, what gear was used

NARRATIVE EXTRACTION — go beyond isolated facts:
- Group related facts into narrative threads: origin story, creative partnership, turning point, unlikely connection. Put these in "storyArcs".
- Identify connections between entities (who worked with whom, what event led to what creation). Put these in "connections".
- Prioritize direct quotes and first-person accounts — mark them explicitly.

SOURCES:
${exaContext}
${transcriptContext ? `\nYOUTUBE TRANSCRIPTS:\n${transcriptContext}` : ""}

Return ONLY valid JSON:
{
  "artistOrigin": "City, Country (birthplace preferred over current residence) — 'unknown' only if truly absent from ALL sources",
  "artistBio": "2-3 factual sentences about who ${artist} is — their background, career, and creative identity",
  "artistFacts": ["Every verified fact about ${artist} — be SPECIFIC: include names, dates, ages, places, quotes. Each fact should be a self-contained detail the writer can use. [CIT N]"],
  "trackFacts": ["Any facts specifically about '${title}' — recording, personnel, who produced it, chart performance, behind-the-scenes stories, direct quotes about the song [CIT N]"],
  "albumContext": "What sources say about '${album || "the album"}'",
  "keyCollaborators": ["Full Name — specific role (e.g. 'produced the beat', 'co-wrote', 'engineered at Studio X') [CIT N]"],
  "storyArcs": ["Cause→effect narrative threads, e.g. 'got kicked out of college → moved to Fort Myers → discovered hip-hop production → first mixtape'"],
  "connections": ["Entity↔entity links, e.g. '${artist} ↔ Producer Name: met at X, collaborated on Y'"],
  "warningsForWriter": ["Caveats: name variations found, different projects referenced, limited track-specific info, etc."]
}`;

  // Curator uses gemini-2.0-flash with an enhanced extraction prompt.
  // 2.5-flash/lite "think" for 30-60s on popular artists — same time as the Writer.
  // 2.0-flash runs in <1s. The enhanced prompt (extraction checklist) compensates for the shallower model.
  const CURATOR_MODELS: string[] = [MODELS.fast];
  const requestBody = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  });

  let res: Response | null = null;
  let curatorModelUsed = CURATOR_MODELS[0];
  try {
    for (const model of CURATOR_MODELS) {
      curatorModelUsed = model;
      res = await geminiGenerate(model, requestBody);
      if (res.ok || (res.status !== 404 && res.status !== 400)) break;
      console.log(`[Curator] Model ${model} unavailable (${res.status}), trying next...`);
    }

    if (!res || !res.ok) {
      const errText = res ? await res.text() : "no response";
      console.error(`[Curator] Gemini error (${curatorModelUsed}):`, res?.status, errText);
      return fallback;
    }
    console.log(`[Curator] Using model: ${curatorModelUsed}`);

    const data = await res.json();
    const candidate = data.candidates?.[0];
    const finishReason = candidate?.finishReason;

    if (finishReason === "RECITATION") {
      console.warn("[Curator] RECITATION — retrying without transcripts");
      // Retry curator without transcript content
      const retryPrompt = prompt.replace(/\nYOUTUBE TRANSCRIPTS:[\s\S]*$/, "");
      const retryRes = await geminiGenerate(curatorModelUsed, {
          contents: [{ role: "user", parts: [{ text: retryPrompt }] }],
          generationConfig: { temperature: 0.2 },
        });
      if (!retryRes.ok) return fallback;
      const retryData = await retryRes.json();
      const retryText = retryData.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!retryText.trim()) return fallback;
      const cleaned = retryText.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      const parsed = JSON.parse(cleaned);
      console.log(`[Curator] (retry) Origin: ${parsed.artistOrigin}, ${parsed.artistFacts?.length || 0} artist facts, ${parsed.trackFacts?.length || 0} track facts`);
      return parsed as CuratedResearch;
    }

    const text = candidate?.content?.parts?.[0]?.text || "";
    if (!text.trim()) {
      console.error("[Curator] Empty response");
      return fallback;
    }

    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned);
    const artistFactCount = parsed.artistFacts?.length || 0;
    const trackFactCount = parsed.trackFacts?.length || 0;
    console.log(`[Curator] Origin: ${parsed.artistOrigin}, ${artistFactCount} artist facts, ${trackFactCount} track facts`);

    // Quality gate: if Exa context was rich (>2000 chars) but Curator extracted very little,
    // retry with 2.5-flash which has better comprehension for complex articles.
    const contextIsRich = exaContext.length > 2000;
    const extractionIsSparse = artistFactCount < 2 && trackFactCount === 0;
    if (contextIsRich && extractionIsSparse && curatorModelUsed === MODELS.fast) {
      console.log(`[Curator] Sparse extraction from rich context (${exaContext.length} chars) — retrying with ${MODELS.pro}`);
      const upgradeRes = await geminiGenerate(MODELS.pro, requestBody);
      if (upgradeRes.ok) {
        const upgradeData = await upgradeRes.json();
        const upgradeText = upgradeData.candidates?.[0]?.content?.parts?.[0]?.text || "";
        if (upgradeText.trim()) {
          const upgradeCleaned = upgradeText.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
          try {
            const upgradeParsed = JSON.parse(upgradeCleaned);
            const upgradeArtistFacts = upgradeParsed.artistFacts?.length || 0;
            const upgradeTrackFacts = upgradeParsed.trackFacts?.length || 0;
            console.log(`[Curator] 2.5-flash retry: ${upgradeArtistFacts} artist facts, ${upgradeTrackFacts} track facts`);
            if (upgradeArtistFacts > artistFactCount || upgradeTrackFacts > trackFactCount) {
              return upgradeParsed as CuratedResearch;
            }
          } catch { /* fall through to original result */ }
        }
      }
    }

    return parsed as CuratedResearch;
  } catch (e) {
    console.error("[Curator] Error:", e);
    return fallback;
  }
}

// ── Nugget Quality Validator ───────────────────────────────────────────
// ── Shared headline generator — used by both validator and assembler ──
function generateHeadlineFromText(text: string): string {
  if (!text) return "";
  const first = text.split(/[.!?]/)[0]?.trim();
  if (first && first.length > 10) {
    return first.length > 80 ? first.slice(0, 77) + "..." : first;
  }
  return text.slice(0, 80);
}

// Agent 3: Code-level check for banned words, vague headlines, structure.
const BANNED_PHRASES = [
  "likely", "suggests", "implies", "might conjure", "could be", "possibly", "perhaps",
  "offers a glimpse", "provides insight", "sheds light on", "speaks to",
  "a testament to", "underscores", "resonate with", "resonates with", "resonated", "resonating", "resonance", "captures the essence",
  "sonic landscape", "soundscape", "sonic palette", "musical tapestry",
  "while specific details are scarce", "although information is limited",
  "this track offers", "this song offers", "the track provides", "the song provides",
  "immerse yourself", "the track's title provides", "provides a crucial clue",
  "isn't just", "wasn't just", "more than just", "not just another",
  "last.fm", "lastfm", "listener overlap", "listener data shows", "listener match",
  // Corporate filler — Gemini's house style when it has nothing to say.
  // These are the "Wikipedia voice" tells the constitution exists to kill.
  // Pete 2026-05-08 round on Dame Atlas: "showcasing comprehensive artistic
  // control", "dynamic artistic community", "close-knit scene where both
  // artists thrive", "gravitate towards", "true creative partnership",
  // "distinct creative vision", "deepening the track's narrative".
  "showcasing", "showcases",
  "comprehensive artistic control", "artistic control",
  "dynamic artistic community", "vibrant artistic community",
  "close-knit scene", "thriving scene",
  "gravitate towards", "gravitate toward",
  "creative partnership", "true creative partnership",
  "distinct creative vision", "creative vision",
  "deepening the track", "deepening the song",
  "unique blend", "distinct blend",
  "indicating a shared", "shared aesthetic",
  "rendition", // restating "version" in flowery Gemini-ese
  "this collaboration brought", "this track demonstrates", "this song demonstrates",
  "highlights", "highlighting",
  "where both artists thrive", "thrive together",
  "both artists thrive", "where artists thrive",
  "musical exploration", "artistic exploration", "creative exploration",
  // Patronizing user-context phrasings. Pete 2026-05-08: "we're
  // wasting time saying 'an artist already among your top listeners'
  // why would me, a fan of that artist, need to be told that?" The
  // listener already knows what they listen to. Re-stating it back is
  // customer-service voice, not nerdy-friend voice.
  "already among your top", "an artist you already", "you've had on rotation",
  "you've been listening to", "as you already know", "as you know",
  "you already listen to", "from your library", "an artist in your library",
  "in your top listens", "among your favorites",
];

// Hallucinated source indicators — publishers/types Gemini invents when it has no real sources
const HALLUCINATED_PUBLISHERS = [
  "music data insights", "internal data", "musicdatainsights",
  "ai music database", "music insights", "artist database",
  "music analytics", "song insights", "track insights",
  // Domain-pattern hallucinations: Gemini invents plausible-sounding
  // music databases/platforms that don't exist.
  "musicmetricsvault", "musicmetrics", "metricsvault",
  "sonic scroll", "sonicscroll", "the sonic scroll",
  "music vault", "musicvault", "artist vault",
  "beat archive", "beatarchive", "sound archive",
  "track vault", "trackvault", "music archive",
  // Corporate-sounding fabrications observed in the wild — these read as
  // legitimate institutional names but are invented when Gemini has no real
  // source. Rule of thumb: a "system" or "team" or "research" publisher is
  // almost always hallucinated.
  "internal system", "music intelligence team", "music intelligence",
  "music research team", "music research", "music analysis team",
  "music editorial team", "editorial team", "research team",
  "general knowledge", "music analysis", "artist research",
  "music database", "song database", "catalog data",
];

// Known real music publications — used as a positive signal when deciding
// whether a publisher is fabricated. NOT a whitelist (unlisted publishers
// aren't rejected), but an unverified source from a known-real publisher
// is more trustworthy than one from an unknown domain.
const KNOWN_REAL_PUBLISHERS = new Set([
  "spotify", "bandcamp", "soundcloud", "youtube", "apple music",
  "pitchfork", "rolling stone", "nme", "billboard", "the guardian",
  "stereogum", "consequence", "the fader", "complex", "xxl",
  "genius", "allmusic", "discogs", "musicbrainz", "last.fm",
  "wikipedia", "resident advisor", "ra", "mixmag", "dj mag",
  "sound on sound", "tape op", "the quietus", "tiny mix tapes",
  "the wire", "fact", "noisey", "vice", "vulture", "spin",
  "exclaim", "paste", "under the radar", "clash", "diy",
  "the line of best fit", "the needle drop", "fantano",
]);

// Catalog platforms — sources that are inherently verifiable metadata
// rather than journalism. When publisher matches one of these, the
// nugget is allowed to ship without a resolved article URL because
// the source IS the platform itself (release date / track length /
// album name are facts you read off the metadata, not facts that need
// a citation). This unblocks honest sparse-artist nuggets like "Dame
// Atlas released 'loved you more' three different ways in 2026" where
// Spotify itself is the source of truth and there's no article to
// link.
const CATALOG_PLATFORMS = new Set([
  "spotify", "bandcamp", "soundcloud", "apple music", "applemusic",
  "youtube music", "tidal", "deezer", "genius", "discogs",
  "musicbrainz", "last.fm", "lastfm", "musicnerd",
  // The artist's own site — Gemini may attribute as the artist's name.
  // We let those through if the rest of the nugget passes other checks.
]);

function isCatalogSource(sourceType: string, publisher: string): boolean {
  const t = (sourceType || "").toLowerCase();
  if (t === "catalog" || t === "youtube") return true;
  const p = (publisher || "").toLowerCase().trim();
  if (!p) return false;
  for (const platform of CATALOG_PLATFORMS) {
    if (p === platform || p.includes(platform)) return true;
  }
  return false;
}

function validateNuggetQuality(nuggets: GeminiNugget[], artist?: string): { valid: boolean; issues: string[]; hallucinated: boolean; vagueHeadlines: boolean; constitutionScores?: number[] } {
  const issues: string[] = [];
  let hallucinatedSourceCount = 0;
  const constitutionScores: number[] = [];

  // Proper noun detector for constitution scoring
  const COMMON_WORDS = new Set(["The", "This", "That", "These", "When", "Where", "What", "How", "His", "Her", "Its", "After", "Before", "During", "From", "Into", "With", "About", "Also", "But", "And", "For", "Not", "All", "Any", "Each", "Every", "Both", "Such", "If", "In", "On", "At", "To", "Of", "A", "An", "By", "As", "Or", "So", "He", "She", "It", "They", "We", "You", "I"]);
  const artistLower = (artist || "").toLowerCase();
  function extractProperNouns(text: string): string[] {
    const matches: string[] = [];
    let match;
    const re = /\b([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,3})\b/g;
    while ((match = re.exec(text)) !== null) {
      const name = match[1].trim();
      const firstWord = name.split(/\s+/)[0];
      if (!COMMON_WORDS.has(firstWord) && name.toLowerCase() !== artistLower && name.length > 2) {
        matches.push(name);
      }
    }
    return [...new Set(matches)];
  }
  const BIOGRAPHY_OPENERS = [/^(born|raised|grew up|hails from|is a|comes from|was born|originally from)\b/i];

  for (let i = 0; i < nuggets.length; i++) {
    const n = nuggets[i];
    let score = 0;
    let hasVagueHeadline = false;
    let hasHallucinatedSource = false;
    // Empty headline — generate one from the first sentence of text
    if (!n.headline?.trim() && n.text?.trim()) {
      n.headline = generateHeadlineFromText(n.text);
      if (n.headline) console.log(`[Validator] Generated headline for nugget ${i} from text: "${n.headline}"`);
    }
    if (!n.headline?.trim()) {
      issues.push(`Nugget ${i} (${n.kind}): empty headline`);
    }
    const allText = `${n.headline} ${n.text}`.toLowerCase();
    for (const banned of BANNED_PHRASES) {
      if (allText.includes(banned.toLowerCase())) {
        issues.push(`Nugget ${i} (${n.kind}): banned phrase "${banned}"`);
      }
    }
    // Check for vague/corporate headline patterns — "[Name]'s [Abstract Noun] [Verb]"
    const headline = n.headline || "";
    const VAGUE_HEADLINE_NOUNS = [
      "digital footprint", "artistic journey", "creative vision", "creative evolution",
      "musical identity", "sonic identity", "artistic identity", "musical journey",
      "creative journey", "musical legacy", "artistic legacy", "musical tapestry",
      "creative process", "artistic evolution", "musical evolution", "artistic vision",
      "cultural impact", "musical landscape", "creative spirit", "artistic spirit",
    ];
    const VAGUE_HEADLINE_VERBS = [
      "takes shape", "comes to life", "comes alive", "takes flight",
      "takes center stage", "takes root", "emerges", "unfolds",
      "evolves", "continues", "begins", "shines through",
    ];
    const headlineLower = headline.toLowerCase();
    for (const noun of VAGUE_HEADLINE_NOUNS) {
      if (headlineLower.includes(noun)) {
        issues.push(`Nugget ${i} (${n.kind}): vague headline noun "${noun}"`);
        hasVagueHeadline = true;
        break;
      }
    }
    for (const verb of VAGUE_HEADLINE_VERBS) {
      if (headlineLower.includes(verb)) {
        issues.push(`Nugget ${i} (${n.kind}): vague headline verb "${verb}"`);
        hasVagueHeadline = true;
        break;
      }
    }
    // Check for generic framing patterns the noun/verb lists miss
    const VAGUE_HEADLINE_PATTERNS = [
      /^the story behind\b/i, /^where .+ meets\b/i, /^a deeper look at\b/i,
      /^beyond the\b/i, /^inside the\b/i, /^more than just a\b/i,
      /^how .+ is reshaping\b/i, /\bunique approach\b/i,
      /^an? emerging voice\b/i, /^the rise of\b/i, /^exploring the\b/i,
      /^the art of\b/i, /^a journey through\b/i, /^the beauty of\b/i,
      /^unveiling\b/i, /^the power of\b/i, /^a new chapter\b/i,
      /\bthis artist\b/i, /\bthis musician\b/i,
      /\byou['\u2019]ve (?:likely |probably )?heard\b/i, /\byou['\u2019]ve already heard\b/i, /\byou already know\b/i,
      /^the (sound|music|art) of\b/i, /\bblending .+ and\b/i,
      /\bpushes? (?:the )?boundar/i, /\bdefies? (?:easy )?categori/i,
    ];
    for (const pat of VAGUE_HEADLINE_PATTERNS) {
      if (pat.test(headline)) {
        issues.push(`Nugget ${i} (${n.kind}): vague headline pattern "${pat.source}"`);
        hasVagueHeadline = true;
        break;
      }
    }

    // Check for hallucinated source types and publishers
    const sourceType = (n.source?.type || "").toLowerCase();
    const sourcePublisher = (n.source?.publisher || "").toLowerCase();
    if (sourceType === "internal-data" || sourceType === "internal_data" || sourceType === "database" || sourceType === "editorial") {
      issues.push(`Nugget ${i} (${n.kind}): hallucinated source type "${n.source.type}"`);
      hallucinatedSourceCount++;
      hasHallucinatedSource = true;
    }
    if (HALLUCINATED_PUBLISHERS.some(hp => sourcePublisher.includes(hp))) {
      issues.push(`Nugget ${i} (${n.kind}): hallucinated publisher "${n.source.publisher}"`);
      hallucinatedSourceCount++;
      hasHallucinatedSource = true;
    }
    // Check for empty quoteSnippet with unverified google search URL — likely fabricated
    const sourceUrl = n.source?.sourceUrl || "";
    const quoteSnippet = n.source?.quoteSnippet || "";
    if (!quoteSnippet && sourceUrl.includes("google.com/search") && sourceType !== "youtube") {
      issues.push(`Nugget ${i} (${n.kind}): no quote + google search URL (likely fabricated)`);
      hallucinatedSourceCount++;
      hasHallucinatedSource = true;
    }

    // ── Constitution scoring (soft checks, logged not blocking) ────────
    const nuggetText = `${n.headline || ""} ${n.text || ""}`;
    const properNouns = extractProperNouns(nuggetText);
    if (properNouns.length >= 1) score += CONSTITUTION_SCORING_CRITERIA.specificity;
    if (properNouns.length >= 2) score += CONSTITUTION_SCORING_CRITERIA.connection;
    const isNovel = !BIOGRAPHY_OPENERS.some(pat => pat.test(headlineLower));
    if (isNovel) score += CONSTITUTION_SCORING_CRITERIA.novelty;
    const wordCount = nuggetText.split(/\s+/).filter(Boolean).length;
    if (wordCount <= 120) score += CONSTITUTION_SCORING_CRITERIA.brevity;
    if (!hasHallucinatedSource) score += CONSTITUTION_SCORING_CRITERIA.realSource;
    if (!hasVagueHeadline) score += CONSTITUTION_SCORING_CRITERIA.factClarity;
    constitutionScores.push(score);
    console.log(`[Constitution] Nugget ${i} (${n.kind}): score ${score}/${MAX_CONSTITUTION_SCORE} | specificity=${properNouns.length >= 1 ? "pass" : "fail"} connection=${properNouns.length >= 2 ? "pass" : "fail"} novelty=${isNovel ? "pass" : "fail"} brevity=${wordCount <= 120 ? "pass" : "fail"}(${wordCount}w) source=${!hasHallucinatedSource ? "pass" : "fail"} headline=${!hasVagueHeadline ? "pass" : "fail"}`);
  }
  const hallucinated = hallucinatedSourceCount >= 2;
  const vagueHeadlines = issues.some(i => i.includes("vague headline") || i.includes("headline leads with artist"));
  return { valid: issues.length === 0, issues, hallucinated, vagueHeadlines, constitutionScores };
}

// ── Generate nuggets with Gemini + Google Search grounding ───────────

/**
 * Resolve a recommended artist's Spotify id so the client can deep-link
 * straight to them instead of falling back to a name search.
 *
 * Deliberately mirrors the resolution fix made in artist-updates:
 * Spotify hosts DUPLICATE entities for the same name and the first search
 * hit is not reliably the real one — picking [0] there sent us to a
 * 1-follower stub with an empty catalog. Exact name match, then most
 * followed. Followers rather than popularity, which is 0 for both
 * entities of a small artist.
 *
 * Best-effort: a null id is fine. The client already falls back to a
 * search-by-name route (`/artist/real::{name}`), so a failed lookup
 * costs a slower navigation, not a broken button.
 */
async function resolveRecommendedArtistId(name: string): Promise<string | undefined> {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  try {
    const token = await getSpotifyAppToken();
    if (!token) return undefined;
    const res = await fetch(
      `https://api.spotify.com/v1/search?type=artist&limit=5&q=${encodeURIComponent(name.trim())}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return undefined;
    const data = await res.json();
    const items = (data?.artists?.items ?? []) as {
      id: string; name: string; followers?: { total: number };
    }[];
    const exact = items.filter((a) => String(a.name).trim().toLowerCase() === wanted);
    if (exact.length === 0) return undefined;
    exact.sort((a, b) => (b.followers?.total ?? 0) - (a.followers?.total ?? 0));
    return exact[0].id;
  } catch (e) {
    console.warn("[Recommend] artist id lookup failed:", e);
    return undefined;
  }
}

interface GeminiNugget {
  headline: string;
  text: string;
  kind: "artist" | "track" | "discovery" | "context";
  listenFor: boolean;
  /** Artist a discovery/collab nugget points the listener toward. The
   *  client renders an "Open {Artist}" button from this. Without it the
   *  recommendation lives only in prose and there is nothing to tap —
   *  the button has existed client-side since the RecommendedButtons
   *  work but nothing ever populated its data. */
  recommendedArtist?: { name: string; spotifyArtistId?: string };
  /** Same idea for a specific track to start with. */
  recommendedTrack?: { artist: string; title: string };
  selectedImageLabel?: string;  // Multimodal: label like "IMG-A1" chosen after visual inspection
  selectedImageUrl?: string;   // Legacy text-only fallback: Exa image URL chosen by Gemini
  imageSearchQuery?: string;   // fallback: search Wikipedia/Commons for this
  imageCaption?: string;
  source: {
    type: "youtube" | "article" | "interview";
    title: string;
    publisher: string;
    sourceUrl?: string;
    quoteSnippet: string;
    locator?: string;
    videoIndex?: number;
  };
}

async function generateWithGemini(
  artist: string,
  title: string,
  album: string | undefined,
  videos: YTVideo[],
  transcripts: Map<string, string>,
  apiKey: string,
  listenCount: number = 1,
  previousNuggets: string[] = [],
  tier: Tier = "casual",
  userTopArtists: string[] = [],
  userTopTracks: string[] = [],
  exaContext?: string,
  exaCitations?: ExaCitation[],
  imageCandidates?: ImageCandidate[],
  sparseData?: boolean,
  spotifyInfo?: SpotifyArtistInfo | null,
  lastFmSimilar?: LastFmSimilarArtist[],
  lastFmTags?: string[],
  trackSearchSkipped?: boolean,
  discoverySearchSkipped?: boolean,
  timingTracker?: { ts: (label: string) => void; te: (label: string) => void },
  collaborators: string[] = [],
): Promise<{ nuggets: GeminiNugget[]; artistSummary: string; groundingChunks: any[]; exaCitations?: ExaCitation[]; noTrackData?: boolean }> {
  const _ts = timingTracker?.ts || (() => {});
  const _te = timingTracker?.te || (() => {});
  const tierConfig = TIER_CONFIG[tier];
  const transcriptContext = videos
    .filter((v) => transcripts.has(v.videoId))
    .map((v, i) => {
      const t = transcripts.get(v.videoId)!;
      return `[VIDEO ${i}] "${v.title}" by ${v.channelTitle} (videoId: ${v.videoId})\nTranscript:\n${t}`;
    })
    .join("\n\n---\n\n");

  const videoListContext = videos
    .map((v, i) => `[VIDEO ${i}] "${v.title}" by ${v.channelTitle} (videoId: ${v.videoId})`)
    .join("\n");

  // Depth tier instructions
  let depthInstruction: string;
  if (listenCount <= 1) {
    depthInstruction = "This is the listener's FIRST TIME hearing this track. Be introductory and welcoming. Set the stage — who is this artist, what's the basic story of this song, and what's one obvious next listen.";
  } else if (listenCount === 2) {
    depthInstruction = "The listener has heard this before. Skip the basics. Go deeper — surprising production details, lesser-known connections, a more adventurous recommendation.";
  } else {
    depthInstruction = "The listener keeps coming back (listen #" + listenCount + "). Give them deep cuts — obscure influences, technical breakdowns, unexpected cultural connections, niche recommendations only a true nerd would know.";
  }

  // Pick random thematic angles for this generation
  const angles = pickAngles(tier, listenCount);
  const angleInstruction = `\nTHEMATIC ANGLES: For the artist and track nuggets, explore these angles: ${angles.join(", ")}. Use these as creative direction — the nugget should still be surprising and specific, not a generic take on the angle.`;

  // Extract previously recommended artist names from discovery headlines to prevent repeats
  const extractedDiscoveryArtists = previousNuggets.length > 0
    ? extractPreviousDiscoveryArtists(previousNuggets)
    : [];

  const nonRepeatInstruction = previousNuggets.length > 0
    ? `\n\nPREVIOUSLY SHOWN — the listener has already seen ALL of these nuggets:
${previousNuggets.map((h) => `- "${h}"`).join("\n")}

FACT-LEVEL DEDUP RULES:
- Do NOT retell the same specific fact, anecdote, or story as any previous nugget, even with different wording. Example: if a previous nugget says the artist "started as a videographer at 15 for a skate team," do NOT retell that same origin story. However, you CAN mention other video work like a specific music video they directed or a different visual project — those are different facts.
- Each nugget must reveal a genuinely NEW piece of information not covered above.
${extractedDiscoveryArtists.length > 0 ? `
PREVIOUSLY RECOMMENDED ARTISTS — do NOT recommend any of these again:
${extractedDiscoveryArtists.map(a => `- ${a}`).join("\n")}
Your discovery nugget MUST feature a DIFFERENT artist not listed above.
` : ""}Every nugget you generate must be about a DIFFERENT fact, angle, and (for discovery) a DIFFERENT recommended artist than anything listed above.`
    : "";

  // Build listener taste context for personalized connections
  const tasteContext = userTopArtists.length > 0
    ? `\nLISTENER PROFILE — use this to personalize your nuggets:
This listener's top artists include: ${userTopArtists.slice(0, 8).join(", ")}.${userTopTracks.length > 0 ? `\nTheir top tracks include: ${userTopTracks.slice(0, 5).join(", ")}.` : ""}
Use this to:
- Draw genuine connections to artists they already love when relevant (not forced)
- Calibrate assumed knowledge — if they already listen to this artist, skip basic biography
- For the discovery nugget: recommend something adjacent to their existing taste that feels like an expert tip
- Do NOT recommend artists already in their top artists list\n`
    : "";

  // Collaborator context — when the primary artist has thin coverage
  // but a collaborator on the track is researchable, you may anchor a
  // nugget in a verifiable fact about the collaborator's role on this
  // track (e.g. "Pete Rango co-wrote 'X' with Ty Symph"). Pete's exact
  // ask: "lead on the collaborator without making it all about the
  // collaborator." So the track + primary artist remain the subject
  // of the nugget; the collaborator is the angle / anchor, not the
  // hero.
  const collaboratorContext = collaborators.length > 0
    ? `\nTRACK COLLABORATORS — "${title}" features ${collaborators.join(", ")} alongside ${artist}.
- ${artist} is the primary artist and the SUBJECT of these nuggets.
- Collaborator(s) are FAIR GAME as anchors for verifiable claims about how this track came together — co-write credit, production role, vocal feature, mix engineer, etc.
- DO NOT make the nugget primarily about the collaborator. The user opened this song to learn about ${artist} + the track. Lead with the track / ${artist}; let the collaborator carry a specific fact you can verify.
- Example shape: "Pete Rango brought the synth chord progression that ended up shaping '4 U'" — track stays the subject, collaborator carries the specific.
- Never invent a collaborator's role. If you don't have a verifiable claim about what they contributed, don't claim one.\n`
    : "";

  // Build music context for accurate genre + discovery recommendations
  const hasSpotifyGenres = spotifyInfo && spotifyInfo.genres.length > 0;
  const hasSpotifyTracks = spotifyInfo && spotifyInfo.topTrackNames.length > 0;
  const hasLastFmSimilar = lastFmSimilar && lastFmSimilar.length > 0;
  const hasLastFmTags = lastFmTags && lastFmTags.length > 0;

  let musicDataContext = `\nMUSIC DATA for "${artist}":`;
  // Catalog data — source may be Spotify OR Apple Music. Prompt labels stay
  // service-agnostic because Gemini copies source names verbatim into nugget
  // text (see the Last.fm comment below for prior burn on this exact issue).
  if (hasSpotifyGenres) {
    musicDataContext += `\nGenres: ${spotifyInfo!.genres.join(", ")}`;
  }
  if (hasLastFmTags) {
    musicDataContext += `\nGenre tags: ${lastFmTags!.join(", ")}`;
  }
  if (hasSpotifyTracks) {
    musicDataContext += `\nTop tracks: ${spotifyInfo!.topTrackNames.join(", ")}`;
  }
  if (spotifyInfo && spotifyInfo.albumNames.length > 0) {
    musicDataContext += `\nAlbums/Singles: ${spotifyInfo!.albumNames.join(", ")}`;
  }
  // Omit the Followers line when the value is 0 — Apple Music has no direct
  // follower count (fetchAppleArtistInfo returns 0), and sending
  // "Followers: 0" to Gemini falsely signals the artist is brand-new/obscure.
  if (spotifyInfo && spotifyInfo.followers > 0) {
    musicDataContext += `\nFollowers: ${spotifyInfo.followers.toLocaleString()}`;
  }
  // Similar artists from listener data — key data for discovery recommendations
  // NOTE: Do NOT mention "Last.fm" in the prompt label — Gemini copies it into nugget text
  if (hasLastFmSimilar) {
    musicDataContext += `\n\nVERIFIED SIMILAR ARTISTS (ranked by listener overlap):`;
    for (const sim of lastFmSimilar!.slice(0, 8)) {
      musicDataContext += `\n- ${sim.name} (${Math.round(sim.match * 100)}% listener overlap)`;
    }
  }

  // Discovery instruction — prioritize Last.fm similar artists when available
  // Build dedup clause for previously recommended discovery artists
  const discoveryDedupClause = extractedDiscoveryArtists.length > 0
    ? `\nDo NOT recommend any of these previously recommended artists: ${extractedDiscoveryArtists.join(", ")}. Pick a DIFFERENT artist.`
    : "";

  if (hasLastFmSimilar) {
    const similarCount = lastFmSimilar!.length;
    if (similarCount <= 3) {
      // Short list — don't force Gemini to always pick the same top match
      musicDataContext += `\n\nDISCOVERY NUGGET INSTRUCTIONS: The VERIFIED SIMILAR ARTISTS above are confirmed similar artists based on real listener data. You may recommend one of them, OR use your own musical knowledge to recommend a different artist. Name the SPECIFIC connection — a shared producer, real collaboration, sample source, label, scene, or documented influence. Don't just say "similar vibe." The recommended artist MUST exist on Spotify. IMPORTANT: Do NOT mention the data source (e.g. "listener data", "listener overlap", "similar artists list") in the nugget text — write as if YOU know this connection from musical knowledge.${discoveryDedupClause}\n`;
    } else {
      musicDataContext += `\n\nDISCOVERY NUGGET INSTRUCTIONS: The VERIFIED SIMILAR ARTISTS above are confirmed similar artists based on real listener data. For the discovery nugget, recommend one of these artists (or a very closely related artist in the same scene). Name the SPECIFIC connection — a shared producer, real collaboration, sample source, label, scene, or documented influence chain. Don't just describe sonic similarity. The recommended artist MUST exist on Spotify. IMPORTANT: Do NOT mention the data source (e.g. "listener data", "listener overlap", "similar artists list") in the nugget text — write as if YOU know this connection from musical knowledge.${discoveryDedupClause}\n`;
    }
  } else {
    musicDataContext += `\n\nDISCOVERY NUGGET INSTRUCTIONS: Use the track names, album names, and genre tags above to understand "${artist}"'s actual musical style. Then recommend an artist with a SPECIFIC connection — a shared producer, label, scene, sample source, or documented influence. Don't just say "similar vibe." The recommended artist MUST exist on Spotify. Do NOT rely on the Exa discovery research — it is unreliable for lesser-known artists. Use YOUR OWN musical knowledge informed by the catalog data above.${discoveryDedupClause}\n`;
  }

  // Adaptive search guidance: tell Gemini when track/discovery research was skipped
  let adaptiveGuidance = "";

  // Sparse data mode: operational guidance only. The tier personas above already
  // handle WHAT to write about when evidence is thin (they pivot to verifiable
  // angles via their palette+selection rule). The Constitution handles fabrication
  // bans globally. This block is the remaining sparse-specific operational layer:
  // tone framing, headline strategy, grounding activation, nugget count.
  if (sparseData) {
    adaptiveGuidance += `\nSPARSE DATA MODE: Very little verified information exists about "${artist}". The persona focus above already pivots to verifiable angles — follow it, don't fabricate the rest.

TONE FRAMING:
- Write like someone who discovered this artist early and is excited to share them, NOT like someone apologizing for lack of Wikipedia coverage.
- Refer back to Constitution rule on meta-commentary: if no specific angle passes the SWAP TEST, REDUCE THE COUNT (but always keep at least 1 nugget — grounded in catalog data or the clearest verifiable anchor you have) rather than writing a nugget about the absence of information.

HEADLINE STRATEGY (sparse-case specific):
- State a specific verifiable fact as the headline, not a tease. Examples: "${artist} has released 3 EPs with no press interviews as of 2024", "${artist} came up in the [city] DIY scene alongside [verified peer]".
- If you only have a single verifiable anchor (a city, a number, a platform), write it as a complete sentence — not as a question or a hook. Anchor + context.
- FORBIDDEN: "An Emerging Voice in Modern Music", "A Fresh Take on [Genre]", "The Rise of [Name]" — these say nothing. Also forbidden: "The city that keeps producing artists like this" (teases, no fact).

GOOGLE SEARCH: You have Google Search available. USE IT. For lesser-known artists, your search results are more valuable than the thin research context. Ground your writing in what you find.

NUGGET COUNT: Write 2-3 nuggets. Write 3 if you have material for 3, but 2 strong nuggets beat 3 weak ones. Never pad.\n`;
  }

  if (trackSearchSkipped) {
    adaptiveGuidance += `\nTRACK NUGGET GUIDANCE: No track-specific articles exist for "${title}". Do NOT describe the track's sound, mood, or atmosphere.
BANNED: "this track likely reflects..." / "expect to hear..." / "while specific details are scarce..." / "Immerse yourself in..." / "The track offers..." / any sentence describing the track's mood, atmosphere, or sonic texture.\n`;
  }
  if (discoverySearchSkipped) {
    adaptiveGuidance += `\nDISCOVERY NOTE: Use the LAST.FM SIMILAR ARTISTS data and your own musical knowledge for the discovery nugget. No additional discovery research was performed.\n`;
  }

  // ── Agent 1: Curate research ─────────────────────────────────────────
  // Skip curator for sparse data — thin results produce thin curation,
  // and the direct path with Google Search grounding does better here.
  let curatedFacts: CuratedResearch | null = null;
  if (exaContext && !sparseData) {
    console.time("[Timing] Curator (Agent 1)"); _ts("curator");
    curatedFacts = await curateResearch(artist, title, album, exaContext, transcriptContext, apiKey, spotifyInfo);
    console.timeEnd("[Timing] Curator (Agent 1)"); _te("curator");
  } else if (exaContext && sparseData) {
    console.log(`[Curator] Skipped — sparse data mode, direct path with Google Search grounding will handle it`);
    // Lightweight collab extraction from raw Exa context for collab bias
    // Patterns to extract collaborator names from raw Exa text.
    // Each pattern captures the FIRST name; comma-separated follow-on names
    // are extracted in a second pass below.
    const collabPatterns: [RegExp, string][] = [
      [/feat(?:uring)?\.?\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "feat"],
      [/(?:produced|co-produced|produces|producing)\s+(?:by|with|for)\s+(?:artists?\s+(?:such\s+as|like|including)\s+)?([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "producer"],
      [/(?:collaboration|collab)\s+(?:with|featuring)\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "feat"],
      [/\bdevelop(?:s|ing|ed)?\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "feat"],
      [/\b(?:did|done|work|works|worked|working)\s+with\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "feat"],
      [/\bfor\s+artists?\s+(?:such\s+as|like|including)\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,4})/g, "feat"],
    ];
    const sparseCollabs: { name: string; role: string }[] = [];
    const addCollab = (name: string, role: string) => {
      const trimmed = name.trim();
      if (trimmed.toLowerCase() !== artist.toLowerCase() && trimmed.length > 2) {
        sparseCollabs.push({ name: trimmed, role });
      }
    };
    for (const [pat, role] of collabPatterns) {
      let match;
      while ((match = pat.exec(exaContext)) !== null) {
        addCollab(match[1], role);
        // Look ahead for comma-separated names: ", Name, Name, and Name"
        const afterMatch = exaContext.slice(match.index + match[0].length);
        const listTail = afterMatch.match(/^(?:,\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,3}))+(?:,?\s+and\s+([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,3}))?/);
        if (listTail) {
          // Extract each comma-separated name
          const commaNames = listTail[0].match(/(?:,\s+|and\s+)([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,3})/g);
          if (commaNames) {
            for (const cn of commaNames) {
              const extracted = cn.replace(/^(?:,\s+|and\s+)/, "").trim();
              addCollab(extracted, role);
            }
          }
        }
      }
    }
    if (sparseCollabs.length > 0) {
      const uniqueCollabs = [...new Map(sparseCollabs.map(c => [c.name, c])).values()];
      curatedFacts = {
        artistOrigin: "unknown", artistBio: "", artistFacts: [], trackFacts: [],
        albumContext: "", keyCollaborators: uniqueCollabs.map(c => `${c.name} — ${c.role}`),
        warningsForWriter: ["Sparse data — collab info extracted from raw context"],
      };
      console.log(`[Curator] Sparse collab extraction: ${uniqueCollabs.map(c => `${c.name} (${c.role})`).join(", ")}`);
    }
  }

  // ── Agent 2: Build writer prompt ───────────────────────────────────
  const imageInstructions = imageCandidates && imageCandidates.length > 0
    ? `
IMAGE SELECTION — at least 1 nugget MUST include an image:
  Visually inspect [IMG-X#] candidates shown after this prompt. Select relevant ones by setting "selectedImageLabel" (e.g., "IMG-A1"). Reject logos, stock photos, placeholders, blank images.
  If no candidate fits, set "imageSearchQuery" — a SPECIFIC Wikipedia-searchable term (e.g., "Bob Ludwig mastering engineer" NOT "Radiohead musician"). For discovery nuggets, search for the RECOMMENDED artist + "musician".
  Include "imageCaption": 6-12 words explaining relevance.`
    : (exaContext
      ? `
IMAGE SELECTION — at least 1 nugget MUST include an image:
  Check [IMG CIT N] URLs in citations. If relevant, set "selectedImageUrl". Otherwise set "imageSearchQuery" (specific subject, NOT the artist).
  For discovery nuggets, search for the RECOMMENDED artist + "musician". Include "imageCaption": 6-12 words.`
      : `
IMAGE SELECTION — at least 1 nugget MUST include an image:
  Set "imageSearchQuery" to the most visual specific thing the nugget names (a person, building/place, ensemble, studio or instrument), written exactly as its Wikipedia article title — e.g. "Tottenham House", "Colin Greenwood" — NOT the artist name.
  For discovery nuggets, search for the RECOMMENDED artist + "musician". Include "imageCaption": 6-12 words.`);

  const imageFieldExample = imageCandidates && imageCandidates.length > 0
    ? `"selectedImageLabel": "IMG-A1 OR omit",`
    : (exaContext ? `"selectedImageUrl": "https://... OR omit",` : "");
  const sourceFieldExample = exaContext ? `"citIndex": 0,` : `"sourceUrl": "https://real-url.com",`;

  let prompt: string;

  // Use curated path only if curator found real substance (>=2 facts).
  // Otherwise fall back to direct path with Google Search grounding.
  const useCuratedPath = curatedFacts && (curatedFacts.artistFacts.length >= 2 || curatedFacts.trackFacts.length >= 1);

  // ── Collaboration bias: lead with collaboration story for Curious/Nerd ──
  const CREATIVE_ROLES = /\b(feat|feature|co-writ|co-produc|producer|produced|produces|producing|band member|vocalist|rapper|singer|songwriter|engineer|engineered|mixed|mixing|mastered|mastering|develop|developed|develops|artist developer|mentor|collaborat)/i;
  let creativeCollabs = curatedFacts?.keyCollaborators.filter(c => CREATIVE_ROLES.test(c)) ?? [];

  // Fallback: if curator put collaborators in artistFacts instead of keyCollaborators,
  // extract names from facts that mention collaboration-related activity.
  if (creativeCollabs.length === 0 && curatedFacts && curatedFacts.artistFacts.length > 0 && (tier === "curious" || tier === "nerd")) {
    const COLLAB_KEYWORDS = /\b(?:develop(?:s|ed|ing)?|produc(?:es|ed|ing|er)|featuring|feat\.|collaborat\w*|mix(?:es|ed|ing)|master(?:s|ed|ing)|co-wr(?:ote|it)|co-produc\w*|work(?:s|ed|ing)\s+with|artists?\s*[:\-])/i;
    const collabFacts = curatedFacts.artistFacts.filter(f => COLLAB_KEYWORDS.test(f));
    if (collabFacts.length > 0) {
      // Extract capitalized proper names from collab-related facts
      const NAME_PATTERN = /\b([A-Z][A-Za-z'.&-]*(?:\s+[A-Z][A-Za-z'.&-]*){0,3})\b/g;
      const STOP_WORDS = new Set(["The", "This", "That", "These", "When", "Where", "What", "How", "His", "Her", "Its", "After", "Before", "During", "From", "Into", "With", "About", "Also", "But", "And", "For", "Not", "All", "Any", "Each", "Every", "Both", "Such", "CIT", "HBO", "BET", "MTV", "NFL", "USA", "NYC"]);
      const extractedNames: string[] = [];
      for (const fact of collabFacts) {
        let match;
        while ((match = NAME_PATTERN.exec(fact)) !== null) {
          const name = match[1].trim();
          const firstWord = name.split(/\s+/)[0];
          if (name.toLowerCase() !== artist.toLowerCase() && name.length > 2 && !STOP_WORDS.has(firstWord)) {
            extractedNames.push(name);
          }
        }
      }
      if (extractedNames.length > 0) {
        const uniqueNames = [...new Set(extractedNames)];
        creativeCollabs = uniqueNames.map(n => `${n} — collaborator`);
        console.log(`[CollabBias] Extracted collabs from artistFacts: ${uniqueNames.join(", ")}`);
      }
    }
  }

  // Only keep collaborators mentioned in trackFacts to avoid cross-track contamination.
  // keyCollaborators is artist-level; collab bias must only feature people on THIS track.
  // Exception: sparse-extracted collabs already came from track-scoped Exa context, so skip this filter.
  const isSparseCollabs = curatedFacts?.warningsForWriter?.some(w => w.includes("Sparse data")) ?? false;
  let collabsForPrompt: string[];
  if (isSparseCollabs) {
    // Sparse extraction already scoped to this track's context — use all creative collabs
    collabsForPrompt = creativeCollabs;
  } else {
    const trackFactsText = (curatedFacts?.trackFacts ?? []).join(" ").toLowerCase();
    const trackSpecificCollabs = creativeCollabs.filter(c => {
      const name = c.split(/\s*[—–]\s*/)[0].trim().toLowerCase();
      const nameWords = name.split(/\s+/);
      return nameWords.length <= 2
        ? trackFactsText.includes(name)
        : trackFactsText.includes(nameWords[0]) && trackFactsText.includes(nameWords[nameWords.length - 1]);
    });
    // For curious/nerd, if track filter removes all collabs but artist-level collabs exist,
    // use them anyway — for lesser-known artists the collaboration story IS the story.
    if (trackSpecificCollabs.length > 0) {
      collabsForPrompt = trackSpecificCollabs;
    } else if (creativeCollabs.length > 0 && (tier === "curious" || tier === "nerd")) {
      collabsForPrompt = creativeCollabs;
      console.log(`[CollabBias] Track filter removed all collabs — falling back to artist-level collabs for ${tier} tier: ${creativeCollabs.map(c => c.split(/\s*[—–-]\s*/)[0].trim()).join(", ")}`);
    } else {
      collabsForPrompt = [];
    }
  }
  const collabNames = collabsForPrompt.map(c => c.split(/\s*[—–-]\s*/)[0].trim());
  const applyCollabBias = collabsForPrompt.length > 0 && (tier === "curious" || tier === "nerd");

  if (useCuratedPath && curatedFacts) {
    // ── Curated path: research pre-processed by Agent 1 ─────────────
    const curatedContext = [
      `ARTIST ORIGIN: ${curatedFacts.artistOrigin}`,
      curatedFacts.artistBio ? `BIO: ${curatedFacts.artistBio}` : "",
      curatedFacts.artistFacts.length > 0
        ? `\nVERIFIED ARTIST FACTS:\n${curatedFacts.artistFacts.map(f => `- ${f}`).join("\n")}`
        : "",
      curatedFacts.trackFacts.length > 0
        ? `\nVERIFIED TRACK FACTS ("${title}"):\n${curatedFacts.trackFacts.map(f => `- ${f}`).join("\n")}`
        : `\nNo verified facts exist specifically about "${title}".`,
      curatedFacts.albumContext ? `\nALBUM: ${curatedFacts.albumContext}` : "",
      curatedFacts.keyCollaborators.length > 0
        ? `\nCOLLABORATORS:\n${curatedFacts.keyCollaborators.map(c => `- ${c}`).join("\n")}`
        : "",
      curatedFacts.storyArcs && curatedFacts.storyArcs.length > 0
        ? `\nSTORY ARCS (use these as narrative threads):\n${curatedFacts.storyArcs.map(a => `- ${a}`).join("\n")}`
        : "",
      curatedFacts.connections && curatedFacts.connections.length > 0
        ? `\nCONNECTIONS:\n${curatedFacts.connections.map(c => `- ${c}`).join("\n")}`
        : "",
      curatedFacts.warningsForWriter.length > 0
        ? `\nNOTES:\n${curatedFacts.warningsForWriter.map(w => `- ${w}`).join("\n")}`
        : "",
    ].filter(Boolean).join("\n");

    // Extract vivid direct quotes from curated facts for the writer to use as color
    const allFacts = [...curatedFacts.artistFacts, ...curatedFacts.trackFacts];
    const directQuotes = allFacts
      .filter(f => /"[^"]{10,}"/.test(f))  // facts containing quoted speech (10+ chars)
      .slice(0, 3);
    const quotesSection = directQuotes.length > 0
      ? `\n\nBEST QUOTES (use these for color — attribution already verified):\n${directQuotes.map(q => `- ${q}`).join("\n")}`
      : "";

    prompt = `${CONSTITUTION_PREAMBLE}

The listener is PLAYING "${title}" by ${artist}${album ? ` from "${album}"` : ""} RIGHT NOW.

RESEARCH BRIEF (verified — these are your primary facts. You may add details from Google Search grounding but NEVER contradict or embellish these facts):
${curatedContext}${quotesSection}

${musicDataContext}${adaptiveGuidance}

DEPTH: ${depthInstruction}
ANGLES: ${angles.join(", ")}
${nonRepeatInstruction}
${tasteContext}${collaboratorContext}

VOICE: ${tierConfig.tone}
${tierConfig.assumedKnowledge}

${buildWriterNonNegotiables(artist)}

STRUCTURE — produce ${tier === "nerd" ? "up to 9" : tier === "curious" ? "up to 6" : "up to 3"} nuggets total (target: ${tier === "nerd" ? "3 each of artist / track-or-context / discovery" : tier === "curious" ? "2 each of artist / track-or-context / discovery" : "1 each of artist / track-or-context / discovery"}). Floor: at least 1 nugget grounded in whatever facts you have (Spotify catalog data, genre tags, track titles, release year, collaborators). Quality > quantity — better to ship N strong nuggets than N+1 padded ones, but for a tier=${tier} listener, fill the slots when you have material.

SHAPE VARIETY (CRITICAL — DO NOT IGNORE): Across the batch, vary structural shape. Pick from this menu and rotate — don't write three causal-chain nuggets in a row:
  • causal-chain: "X happened because Y, then Z" (Phil Collins / talkback mic shape)
  • inversion: "the song was meant for X but ended up Y" (Tyler / EARFQUAKE shape)
  • confessional/quote: "[Artist] said: '...'" — direct speech that lands
  • listen-for: "in the [bridge / second chorus / outro], you can hear [specific element]"
  • catalog-stat: "this is [Artist]'s [Nth] release / [N-track] album / first feature with X"
  • scene-connection: "[Artist] sits in the [scene/label/city] alongside [N1, N2]"
  • user-bridge: "you've had [user's top artist] on rotation — [Artist] connects via [specific link]" (use sparingly, only when honest)
Two of the same shape in one batch is a defect. If you only have material for one shape, write fewer nuggets — don't pad.

KIND ASSIGNMENT (optional structural guide):
- **artist** (kind: "artist"): ${applyCollabBias
      ? `Focus on the collaboration behind this track. Key creative partners: ${collabsForPrompt.join("; ")}. ONLY discuss work on "${title}" — do NOT reference other tracks or albums by ${artist}. Tell the story of their creative relationship — how they connected, what each brought to the table, and how this collaboration shaped the music. ${tier === "nerd" ? "Include specific production roles, studio dynamics, and technical contributions." : "Name specific people and moments."}`
      : tierConfig.artistFocus}. listenFor: false.
- **track OR context** — YOUR CHOICE based on what's most interesting:
   - Use kind "track" (listenFor: true) if you have a specific, surprising story about how "${title}" was made — recording, production, personnel, origin. ${tierConfig.trackFocus}
   - Use kind "context" (listenFor: false) if a different artist story would be more compelling — a separate chapter of their career that nugget 1 didn't cover.${curatedFacts.trackFacts.length === 0 ? `\n   No verified track facts exist, so "context" is likely the stronger choice. Pick from VERIFIED ARTIST FACTS — choose the most surprising fact NOT used in nugget 1. Do NOT describe the track's sound/mood/atmosphere.` : ""}
   Pick whichever makes the stronger nugget. If in doubt, pick "track".
- **discovery** (kind: "discovery"): ${tierConfig.discoveryFocus}. Be opinionated like a knowledgeable friend. listenFor: false.
   HONESTY RULE: Only claim a connection you can verify from the research. If the source says "had demos with" or "worked on unreleased material," do NOT write "you've already heard their work on X" — that implies released music. State exactly what the source says.
${applyCollabBias ? `\nANTI-SATURATION RULE (MANDATORY):
- Nugget 1 already covers: ${collabNames.join(", ")}.
- Nugget 2 (track or context) MUST NOT center on ${collabNames.join(" or ")}. They may appear in passing, but the focus must be a different angle entirely.
- Nugget 3 (discovery): recommend someone NOT already the focus of nuggets 1 or 2. Other collaborators in ${artist}'s circle are fair game — just pick someone who wasn't already discussed.` : ""}
SOURCES: Match facts to [CIT N] citations via "citIndex" when you have research material. For Spotify/Bandcamp/Soundcloud catalog facts (release dates, track counts, album names, feature credits), source.type = "catalog" with publisher = "Spotify" / "Bandcamp" / etc. — no citIndex needed. Do not invent URLs.
${imageInstructions}

ALSO generate "artistSummary": 2-3 punchy sentences about ${artist}.

Return ONLY valid JSON:
{
  "artistSummary": "...",
  "nuggets": [
    {
      "headline": "Complete fact in one sentence, sentence case, names the artist by NAME (never 'their' / 'his' / 'her' / 'they' for the artist). No tease, no Title Case, no abstract-noun pattern.",
      "text": "1-3 sentences. Each MUST add a new load-bearing noun or verb (person, place, time, instrument, label, role, action) NOT in the headline. NEVER use a pronoun for the artist — re-use the artist's name. No restatement, no padding ('creative partnership', 'distinct vision', 'unique blend', 'showcasing', 'gravitate towards', 'thriving scene'), no soft hedging.",
      "kind": "artist|track|context|discovery",
      "listenFor": false,
      ${imageFieldExample}
      "imageSearchQuery": "the most visual specific thing this nugget names other than ${artist} — a person, building/place, ensemble, studio or instrument — written exactly as its Wikipedia article title (e.g. 'Tottenham House', 'Colin Greenwood', 'Spike Stent'); omit if the nugget is only about ${artist}",
      "imageCaption": "6-12 word caption",
      "mentionedArtists": ["every OTHER musician or band the headline or text names (collaborators, influences, recommendations), spelled exactly as written in the copy; [] if none. Never ${artist}."],
      "recommendedArtist": { "name": "OMIT unless kind is discovery. The ONE artist this nugget points the listener toward — exactly as you named them in the text, no extra words." },
      "recommendedTrack": { "artist": "...", "title": "OMIT unless you named a specific song to start with. Must be a real track by recommendedArtist that you actually referenced." },
      "source": {
        "type": "youtube|article|interview",
        "title": "Source title",
        "publisher": "Real publisher name",
        ${sourceFieldExample}
        "quoteSnippet": "Verbatim passage supporting the entire headline and body from the selected citation"
      }
    }
  ]
}`;
  } else {
    // ── Direct path: no curation (no Exa, or curation too thin) ──────
    // Include Exa research if available; also enable Google Search grounding when no Exa
    const hasExaResearch = !!exaContext;
    const exaSection = hasExaResearch
      ? `\nRESEARCH MATERIAL (cite by [CIT N] index):\n${exaContext}

CITATION RULES — these are HARD constraints, not preferences:
1. Every nugget body's source MUST be a real entry from RESEARCH MATERIAL above. Set "citIndex" to the [CIT N] you're citing. If no [CIT N] supports the fact, do not write that fact.
2. The publisher you name in source.publisher MUST literally appear in the [CIT N] you reference (its title, URL, or text). Do NOT name a publisher you "know" from elsewhere — Attack Magazine, Pitchfork, Stereogum, etc. — unless that exact publisher is in the cited [CIT N].
3. Do NOT name a specific year, quote, person, or interview unless it appears verbatim in the cited [CIT N] text. If you have an [CIT N] that mentions the artist generally but not the specific year/quote you want to cite, drop the year/quote.
4. If the only honest citation is the artist's own platform (Bandcamp / Spotify / Soundcloud / their website), use that. Don't dress it up as a journalism citation.
5. If RESEARCH MATERIAL is too thin to support a fact with two specific verifiable anchors (year + person, person + venue, song title + label, etc.), return fewer nuggets rather than fabricate.

Do not invent URLs. Do not invent publishers. Do not invent years or quotes.\n`
      : "";
    const curatorBrief = curatedFacts
      ? `\nCURATOR NOTES: Origin=${curatedFacts.artistOrigin}. ${curatedFacts.warningsForWriter.join(". ")}\n`
      : "";
    prompt = `${CONSTITUTION_PREAMBLE}

The listener is PLAYING "${title}" by ${artist}${album ? ` from "${album}"` : ""} RIGHT NOW. They can hear what it sounds like — tell them things they CAN'T know from listening alone.

"${artist}" is the EXACT artist name. Do NOT use info about other people with similar names. Do NOT confuse the song title with films, games, or other media.
${exaSection}${curatorBrief}
${musicDataContext}${adaptiveGuidance}

DEPTH: ${depthInstruction}
ANGLES: ${angles.join(", ")}
${nonRepeatInstruction}
${tasteContext}${collaboratorContext}

${transcriptContext ? `YOUTUBE TRANSCRIPTS:\n${videoListContext}\n${transcriptContext}\n` : (videoListContext ? `Available YouTube videos:\n${videoListContext}\n` : "")}

VOICE: ${tierConfig.tone}
${tierConfig.assumedKnowledge}

${buildWriterNonNegotiables(artist, [
  "NEVER fabricate collaborations with famous people unless verifiable.",
  "Prefer birthplace over current city as the artist's origin.",
])}

STRUCTURE — produce 1-3 nuggets (always at least 1, up to 3 if strong). Prefer fewer strong nuggets over padded weak ones, but ALWAYS return at least one nugget grounded in whatever facts you have (Spotify catalog data, genre tags, track titles, release year, collaborators in research):
1. **artist** (kind: "artist"): ${applyCollabBias
      ? `Focus on the collaboration behind this track. Key creative partners: ${collabsForPrompt.join("; ")}. ONLY discuss work on "${title}" — do NOT reference other tracks or albums by ${artist}. Tell the story of their creative relationship — how they connected, what each brought to the table, and how this collaboration shaped the music. ${tier === "nerd" ? "Include specific production roles, studio dynamics, and technical contributions." : "Name specific people and moments."}`
      : ((tier === "curious" || tier === "nerd") && hasExaResearch
        ? `LEAD WITH COLLABORATORS. If the research mentions collaborators, featured artists, producers, engineers, or creative partners who worked with ${artist}, make THIS nugget about them — name the people, how they connected, what they created together. Collaborators are more interesting than origin stories. Save biography for nugget 2.`
        : tierConfig.artistFocus)}. listenFor: false.
2. **track OR context** — YOUR CHOICE based on what's most interesting:
   - Use kind "track" (listenFor: true) if you have a specific, surprising story about how "${title}" was made — recording, production, personnel, origin. ${tierConfig.trackFocus}
   - Use kind "context" (listenFor: false) if a different artist story would be more compelling — a separate chapter of their career that nugget 1 didn't cover.${trackSearchSkipped ? `\n   No track-specific articles exist, so "context" is likely the stronger choice. Pick the most surprising fact NOT used in nugget 1. Do NOT describe the track's sound/mood/atmosphere.` : ""}${(tier === "curious" || tier === "nerd") && hasExaResearch ? `\n   If nugget 1 covers collaborators, use nugget 2 for ${artist}'s origin story or career turning point instead.` : ""}
   Pick whichever makes the stronger nugget. If in doubt, pick "track".
3. **discovery** (kind: "discovery"): ${tierConfig.discoveryFocus}. listenFor: false.
   HONESTY RULE: Only claim a connection you can verify from the research. If the source says "had demos with" or "worked on unreleased material," do NOT write "you've already heard their work on X" — that implies released music. State exactly what the source says.${(tier === "curious" || tier === "nerd") ? `\n\nNO-REPEAT RULE: Nugget 3 (discovery) MUST NOT recommend someone already discussed in nuggets 1 or 2. Collaborators and artists in ${artist}'s circle are great picks — just make sure they weren't already the focus of an earlier nugget.` : ""}
${applyCollabBias ? `\nANTI-SATURATION RULE (MANDATORY):
- Nugget 1 already covers: ${collabNames.join(", ")}.
- Nugget 2 (track or context) MUST NOT center on ${collabNames.join(" or ")}. They may appear in passing, but the focus must be a different angle entirely.
- Nugget 3 (discovery): recommend someone NOT already the focus of nuggets 1 or 2. Other collaborators in ${artist}'s circle are fair game — just pick someone who wasn't already discussed.` : ""}${imageInstructions}

ALSO generate "artistSummary": 2-3 punchy sentences about ${artist}.

Return ONLY valid JSON:
{
  "artistSummary": "...",
  "nuggets": [
    {
      "headline": "Tease the story — make them need to read more",
      "text": "1-3 sentences building on the headline",
      "kind": "artist|track|context|discovery",
      "listenFor": false,
      "imageSearchQuery": "the most visual specific thing this nugget names other than ${artist} — a person, building/place, ensemble, studio or instrument — written exactly as its Wikipedia article title (e.g. 'Tottenham House', 'Colin Greenwood', 'Spike Stent'); omit if the nugget is only about ${artist}",
      "imageCaption": "6-12 word caption",
      "source": {
        "type": "youtube|article|interview",
        "title": "Source title",
        "publisher": "Real publisher name",
        ${sourceFieldExample}
        "quoteSnippet": "Verbatim passage supporting the entire headline and body from the selected citation"
      }
    }
  ]
}`;
  }

  const parts = buildMultimodalParts(prompt, imageCandidates);
  // Cap temperature at 0.75 for sparse data to reduce hallucination risk while
  // preserving enough creativity for engaging writing (nerd tier normally runs at 0.8).
  const effectiveTemp = sparseData ? Math.min(tierConfig.temperature, 0.75) : tierConfig.temperature;
  const body: any = {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: effectiveTemp },
  };

  // Enable Google Search grounding when Exa context is missing OR sparse.
  // Previously this only fired when exaContext was completely empty, which meant
  // even thin/useless Exa results suppressed grounding — causing hallucination
  // for lesser-known artists where Exa returns 1-2 low-quality pages.
  if (!exaContext || sparseData) {
    body.tools = [{ google_search: {} }];
    if (sparseData && exaContext) {
      console.log(`[Grounding] Enabling Google Search grounding despite Exa context — sparse data mode`);
    }
  }


  // Retry up to 3 times on 429
  console.time("[Timing] Writer (Agent 2)"); _ts("writer");
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await geminiGenerate(tierConfig.model, body);

    if (res.ok) {
      const data = await res.json();
      const candidate = data.candidates?.[0];

      // Check for blocked/empty responses
      const finishReason = candidate?.finishReason;
      if (finishReason === "SAFETY") {
        console.warn("Gemini blocked response due to SAFETY");
        throw new Error("Gemini blocked response: SAFETY");
      }
      if (finishReason === "RECITATION") {
        console.warn("Gemini blocked response due to RECITATION, will retry without transcripts");
        throw new RecitationError();
      }

      const text = candidate?.content?.parts?.[0]?.text || "";
      const groundingChunks = candidate?.groundingMetadata?.groundingChunks || [];

      if (!text.trim()) {
        console.error("Gemini returned empty text. Candidate:", JSON.stringify(candidate));
        if (attempt < 2) {
          console.log("Empty response, retrying...");
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        throw new Error("Gemini returned empty response after retries");
      }

      let parsed: { nuggets: GeminiNugget[]; artistSummary?: string };
      try {
        const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
        parsed = JSON.parse(cleaned);
      } catch {
        console.error("Failed to parse Gemini response:", text.slice(0, 500));
        if (attempt < 2) {
          console.log("Parse failed, retrying...");
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        throw new Error("Failed to parse Gemini response");
      }
      // ── Agent 3: Validate nugget quality ────────────────────────────
      const validation = validateNuggetQuality(parsed.nuggets || [], artist);
      if (!validation.valid) {
        console.log(`[Validator] ${validation.issues.length} quality issues: ${validation.issues.join("; ")}`);
        // If hallucinated sources detected and we haven't retried for quality yet, retry
        if (validation.hallucinated && attempt < 2) {
          console.log(`[Validator] Hallucinated sources detected — retrying with hardened prompt`);
          // Add anti-hallucination reinforcement to the prompt
          const hardenedPart = {
            role: "user",
            parts: [{ text: `CRITICAL CORRECTION: Your previous response contained fabricated sources (fake publishers, made-up source types like "internal-data"). This is unacceptable.

RULES FOR THIS RETRY:
- Source type MUST be one of: "youtube", "article", "interview"
- Publisher MUST be a real, verifiable publication name (e.g. "Pitchfork", "Rolling Stone", "The Guardian", "NME", "Bandcamp Daily")
- If you cannot find a real source for a fact, use the source that informed you (even if it's a Google Search result) and set quoteSnippet to the relevant excerpt
- Do NOT invent publishers like "Music Data Insights" or source types like "internal-data"
- If you truly have NO verifiable information about this artist, write FEWER nuggets with what you can verify rather than fabricating 3 nuggets

Regenerate the nuggets now with REAL sources only.` }],
          };
          body.contents = [...body.contents, hardenedPart];
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        // Retry on banned phrases
        const bannedIssues = validation.issues.filter(i => i.includes("banned phrase"));
        if (bannedIssues.length > 0 && attempt < 2) {
          console.log(`[Validator] Banned phrases detected — retrying`);
          const bannedFound = bannedIssues.map(i => {
            const match = i.match(/"([^"]+)"/);
            return match ? match[1] : "";
          }).filter(Boolean);
          const correctionPart = {
            role: "user",
            parts: [{ text: `CORRECTION: Your response used banned phrases: ${bannedFound.map(b => `"${b}"`).join(", ")}. These phrases are NEVER allowed. Rewrite the affected nuggets with confident, specific language. Return the complete JSON with all 3 nuggets.` }],
          };
          body.contents = [...body.contents, correctionPart];
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        // Retry on vague headlines
        if (validation.vagueHeadlines && attempt < 2) {
          const vagueIssues = validation.issues.filter(i => i.includes("vague headline") || i.includes("headline leads with artist"));
          console.log(`[Validator] Vague headlines detected — retrying: ${vagueIssues.join("; ")}`);
          const headlineFixPart = {
            role: "user",
            parts: [{ text: `CORRECTION: Some headlines are too vague or generic. Specific issues: ${vagueIssues.join("; ")}.

REWRITE RULES — headlines STATE the fact, they don't tease it:
- The reader should finish the headline and already know the core surprise. The body adds context, citation, and depth.
- Write a complete sentence that delivers the payload. No "wait, what?" teasers.
- Never use framing titles like "The Story Behind...", "Beyond the...", "A Deeper Look At..."
- GOOD: "${artist} nearly deleted the bedroom demo that became their label debut", "${artist} met their main producer after a wrong-number phone call", "${artist}'s label rejected [track] three times before agreeing to release it"
- BAD: "The demo that almost got deleted" (no fact, just tease), "They only met because someone dialed the wrong number" (who? what?), "An Emerging Voice in Modern Music" (says nothing), "The Creative Vision Takes Shape" (abstract nouns)
- A good headline, when the body is removed, still teaches the reader something concrete. A bad headline only intrigues.

Return the complete JSON with all nuggets, with improved headlines.` }],
          };
          body.contents = [...body.contents, headlineFixPart];
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
      }

      // Post-process: scrub any surviving banned phrases from nugget text.
      // Gemini sometimes ignores the ban even after retry — this is a code-level guarantee.
      const BANNED_REPLACEMENTS: Record<string, string> = {
        "sonic landscape": "production style", "sonic landscapes": "production styles",
        "soundscape": "production", "soundscapes": "productions",
        "sonic palette": "sound", "musical tapestry": "style",
        "captures the essence": "reflects the spirit",
        "a testament to": "a reflection of",
        "offers a glimpse": "shows",
        "immerse yourself": "dive",
        "promote messages of love, hope, and perseverance": "support creative growth",
        "promote a message of love, hope, and perseverance": "support creative growth",
        "a message of love, hope, and perseverance": "creative resilience",
        "love, hope, and perseverance": "",
        "messages of love": "",
        "messages of hope": "",
        "promoting messages of": "focused on",
        "promote messages of": "support",
        "is resonating": "is connecting",
        "sound is resonating": "sound is connecting",
        "you've heard": "you may not know",
        "you\u2019ve heard": "you may not know",
        "you've likely heard": "you may not know",
        "you\u2019ve likely heard": "you may not know",
        "you've probably heard": "you may not know",
        "you\u2019ve probably heard": "you may not know",
        "you've already heard": "you may not know",
        "you\u2019ve already heard": "you may not know",
      };
      for (const nugget of (parsed.nuggets || [])) {
        for (const [banned, replacement] of Object.entries(BANNED_REPLACEMENTS)) {
          const regex = new RegExp(banned, "gi");
          nugget.headline = nugget.headline.replace(regex, replacement);
          nugget.text = nugget.text.replace(regex, replacement);
        }
      }
      // Also clean artistSummary
      if (parsed.artistSummary) {
        for (const [banned, replacement] of Object.entries(BANNED_REPLACEMENTS)) {
          parsed.artistSummary = parsed.artistSummary.replace(new RegExp(banned, "gi"), replacement);
        }
      }

      // Stamp "context" kind on nugget 2 when no track data exists.
      // Flag sparse track data — the main handler enforces kind order via expectedKinds.
      const noTrackData = !curatedFacts?.trackFacts?.length && trackSearchSkipped;

      console.timeEnd("[Timing] Writer (Agent 2)"); _te("writer");
      return { nuggets: parsed.nuggets || [], artistSummary: parsed.artistSummary || "", groundingChunks, exaCitations, noTrackData };
    }

    if (res.status === 429 && attempt < 2) {
      const errData = await res.json().catch(() => null);
      const retryInfo = errData?.error?.details?.find((d: any) => d["@type"]?.includes("RetryInfo"));
      const retryDelay = retryInfo?.retryDelay || "5s";
      const delaySec = parseFloat(retryDelay.replace("s", "")) || 5;
      const waitMs = Math.min((delaySec + 2) * 1000, 15000);
      console.log(`Rate limited, waiting ${waitMs / 1000}s before retry ${attempt + 1}...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    const errText = await res.text();
    console.error("Gemini API error:", res.status, errText);
    throw new Error(`Gemini API error: ${res.status}`);
  }

  throw new Error("Gemini API failed after retries");
}

// ── Main handler ─────────────────────────────────────────────────────
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { artist, title, album, deepDive, context, sourceTitle, sourcePublisher, imageCaption, imageQuery, listenCount, previousNuggets, tier: rawTier, userTopArtists: rawTopArtists, userTopTracks: rawTopTracks, spotifyArtistImageUrl: rawSpotifyArtistImageUrl, spotifyTrackId: rawSpotifyTrackId, appleTrackId: rawAppleTrackId, durationSec: rawDurationSec, firstNuggetOnly: rawFirstNuggetOnly, collaborators: rawCollaborators } = body;
    const firstNuggetOnly = rawFirstNuggetOnly === true;
    // Collaborators on the track (other Spotify artists besides the primary).
    // Pete 2026-05-08: "Pete Rango is a collaborator on this track and there's
    // plenty of information on Pete Rango so no need to hallucinate." When the
    // primary artist is sparse, we use collaborator data to anchor real
    // verifiable nuggets (e.g. "Pete Rango co-composed 'X' with Ty Symph") —
    // can lead with the collaborator without making it ALL about them.
    const safeCollaborators: string[] = Array.isArray(rawCollaborators)
      ? rawCollaborators.slice(0, 5).map((c: unknown) => (typeof c === "string" ? c.slice(0, 100) : "")).filter(Boolean)
      : [];
    // Default to 240s (avg song) when caller omits — used for cache-side
    // timestamp computation so pre-gen flows (which don't know duration yet)
    // can still produce a valid cached Nugget[] shape.
    const cacheDurationSec = normalizeCacheDuration(rawDurationSec);
    const tier: Tier = (rawTier === "casual" || rawTier === "curious" || rawTier === "nerd") ? rawTier : "casual";

    // ── Input validation ────────────────────────────────────────────
    const MAX_STR = 300;
    const MAX_CONTEXT = 2000;
    const MAX_ARRAY = 50;

    if (!artist || typeof artist !== "string" || artist.trim().length === 0 || artist.length > MAX_STR) {
      return new Response(JSON.stringify({ error: "Invalid artist (max 300 chars)" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (!title || typeof title !== "string" || title.trim().length === 0 || title.length > MAX_STR) {
      return new Response(JSON.stringify({ error: "Invalid title (max 300 chars)" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (album !== undefined && album !== null && (typeof album !== "string" || album.length > MAX_STR)) {
      return new Response(JSON.stringify({ error: "Invalid album" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (context !== undefined && (typeof context !== "string" || context.length > MAX_CONTEXT)) {
      return new Response(JSON.stringify({ error: "Invalid context (max 2000 chars)" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const safeListenCount = Math.max(1, Math.min(10, typeof listenCount === "number" ? Math.floor(listenCount) : 1));
    const safePreviousNuggets: string[] = Array.isArray(previousNuggets)
      ? previousNuggets.slice(0, MAX_ARRAY).map((s: unknown) => (typeof s === "string" ? s.slice(0, 200) : "")).filter(Boolean)
      : [];
    const safeSourceTitle = typeof sourceTitle === "string" ? sourceTitle.slice(0, 300) : undefined;
    const safeSourcePublisher = typeof sourcePublisher === "string" ? sourcePublisher.slice(0, 200) : undefined;
    const safeImageCaption = typeof imageCaption === "string" ? imageCaption.slice(0, 300) : undefined;
    const safeImageQuery = typeof imageQuery === "string" ? imageQuery.slice(0, 300) : undefined;
    const safeTopArtists: string[] = Array.isArray(rawTopArtists)
      ? rawTopArtists.slice(0, 10).map((s: unknown) => (typeof s === "string" ? s.slice(0, 100) : "")).filter(Boolean)
      : [];
    const safeTopTracks: string[] = Array.isArray(rawTopTracks)
      ? rawTopTracks.slice(0, 10).map((s: unknown) => (typeof s === "string" ? s.slice(0, 100) : "")).filter(Boolean)
      : [];
    const safeSpotifyArtistImageUrl: string | undefined =
      typeof rawSpotifyArtistImageUrl === "string" && rawSpotifyArtistImageUrl.startsWith("http")
        ? rawSpotifyArtistImageUrl.slice(0, 500)
        : undefined;
    // Spotify track ID for recommendations (e.g., "7mYphBaMfblb6iu1saj3MC")
    const safeSpotifyTrackId: string | undefined =
      typeof rawSpotifyTrackId === "string" && /^[a-zA-Z0-9]{22}$/.test(rawSpotifyTrackId)
        ? rawSpotifyTrackId
        : undefined;
    // Apple Music catalog ID for Apple users (e.g., "1109715168").
    // Apple song catalog IDs are numeric strings 7-15 digits. Songs are
    // typically 9-10; the upper bound accommodates longer IDs seen on some
    // legacy/compilation tracks. Anything shorter than 7 is almost certainly
    // an artist or album ID passed in error and would 404 the /songs/:id
    // lookup, wasting a round-trip to Apple before falling through to
    // name-search. When set, we route to fetchAppleArtistInfo instead of
    // the Spotify enrichment path.
    const safeAppleTrackId: string | undefined =
      typeof rawAppleTrackId === "string" && /^\d{7,15}$/.test(rawAppleTrackId)
        ? rawAppleTrackId
        : undefined;

    const GOOGLE_AI_API_KEY = Deno.env.get("GOOGLE_AI_API_KEY");
    if (!GOOGLE_AI_API_KEY) {
      throw new Error("GOOGLE_AI_API_KEY is not configured");
    }
    // YouTube Data API v3 requires a separate Google Cloud API key
    // (different from the Gemini AI key). Falls back to GOOGLE_AI_API_KEY
    // only if the dedicated key isn't set yet.
    const YOUTUBE_API_KEY = Deno.env.get("YOUTUBE_API_KEY") || GOOGLE_AI_API_KEY;

    // ── Deep Dive mode ──────────────────────────────────────────────
    if (deepDive) {
      const denied = await authorizePaidVerification(req, cacheAdminClient as unknown as Parameters<typeof authorizePaidVerification>[1], corsHeaders);
      if (denied) return denied;
      const result = await generateVerifiedDeepDive({
        artist, title, context, sourceUrl: typeof body.sourceUrl === "string" ? body.sourceUrl : "",
        googleKey: GOOGLE_AI_API_KEY, exaKey: Deno.env.get("EXA_API_KEY"),
      });
      return new Response(JSON.stringify({ deepDive: result }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── First-nugget-only fast path ────────────────────────────────
    // Used by stories pre-gen on Browse: we want exactly ONE nugget
    // cached per top track so the user sees content the moment they
    // tap a pink-ring story, with the rest of the per-tier nuggets
    // generated AFTER tap (Pete: "stories should have NEVER preloaded
    // 3 nuggets... at least 1 nugget loaded for whatever nerd level
    // profile you're on... when I click the pink circle, display that
    // nugget while song plays and trigger the rest to start
    // generating").
    //
    // Goals: minimal wall-time, minimal Gemini cost, honest sourcing.
    // We skip the Curator + multi-kind loop entirely. Single Exa
    // search for grounding, single Gemini call for one artist-kind
    // nugget, validate, source-filter, cache, return.
    if (firstNuggetOnly) {
      const t0 = Date.now();
      const EXA_API_KEY_FAST = Deno.env.get("EXA_API_KEY");

      // 1. Optional Exa research — skipped silently if key missing.
      //    Single artist-scoped search; cheaper than the 3-query Curator.
      //    Wrapped in a hard 6s timeout because `searchExaPages` itself
      //    has no abort logic — when Exa is slow (which happens often
      //    for indie/sparse artists with thin crawled coverage) the
      //    request hangs forever and the firstNuggetOnly call never
      //    returns. That's exactly the "Pete Rango / Cherele stories
      //    hang past 45s" symptom Pete reported. Falling back to
      //    sparse-mode (no research) is fine — the synthetic cache
      //    row will fire if Gemini also can't anchor anything.
      const FAST_EXA_TIMEOUT_MS = 6_000;
      let firstExaContext = "";
      let firstExaCitations: ExaCitation[] = [];
      if (EXA_API_KEY_FAST) {
        try {
          const exaPromise = searchExaPages(
            `${artist} interview production credits collaborators`,
            "first-nugget",
            EXA_API_KEY_FAST,
            0,
            [artist],
            ["facebook.com", "instagram.com", "tiktok.com"],
            { numResults: 4 },
          );
          const exaResult = await Promise.race([
            exaPromise,
            new Promise<{ timedOut: true }>((resolve) =>
              setTimeout(() => resolve({ timedOut: true }), FAST_EXA_TIMEOUT_MS),
            ),
          ]);
          if ("timedOut" in exaResult) {
            console.warn(`[firstNuggetOnly] Exa timed out after ${FAST_EXA_TIMEOUT_MS}ms for ${artist} — falling back to sparse mode`);
          } else {
            firstExaContext = exaResult.answer;
            firstExaCitations = exaResult.citations;
          }
        } catch (e) {
          console.warn(`[firstNuggetOnly] Exa failed for ${artist}:`, e);
        }
      }

      // 2. Honest body-text mention check — same logic as the main
      //    pipeline. If the artist isn't actually mentioned anywhere in
      //    the research we got back, fall through to a synthetic-style
      //    catalog-grounded prompt instead of pretending to journalism.
      const artistLowerFast = artist.toLowerCase();
      const sparseFast = firstExaCitations.length <= 1 &&
        !(firstExaContext && firstExaContext.toLowerCase().includes(artistLowerFast));

      const tierGuidanceFast = sparseFast
        ? "Audience: tier-aware fan, but research is thin. Stick to verifiable basics from the catalog data and the user's own taste — name a real song or release, point at a connection to an artist already in their top list when honest."
        : tier === "nerd"
          ? "Audience: hardcore music nerd. Surface a deep production / session-credit / lineage detail."
          : tier === "curious"
            ? "Audience: curious fan. Lead with a specific person, collaborator, or cause-and-effect moment."
            : "Audience: casual listener. Relatable origin, turning-point moment, or unlikely personal detail.";

      const researchSectionFast = sparseFast
        ? `\nNo external journalism is available about ${artist}. Use only:\n- Genre context (general, no specific publication claims)\n- The artist's name as it appears in their catalog\n- The user's top artists (for honest "if you like X, this maps to Y" framing): ${safeTopArtists.slice(0, 6).join(", ") || "(none)"}\nDo NOT name a publication, year, quote, person, venue, or label that you don't already know to be true from the catalog facts above.`
        : `\nRESEARCH MATERIAL (cite by [CIT N] index):\n${firstExaContext}\n\nCITATION RULES — HARD constraints:\n1. source.citIndex MUST point to a real [CIT N] above. No citIndex → no nugget.\n2. source.publisher MUST literally appear in the [CIT N] you reference.\n3. Do NOT name a publication, year, quote, or person that doesn't appear verbatim in the cited [CIT N].\n4. If the only honest source is the artist's own platform (Bandcamp/Soundcloud/their site), use that — don't dress it up as journalism.`;

      const fastPrompt = `${CONSTITUTION_PREAMBLE}

The user is about to start playing "${title}" by ${artist}${album ? ` from "${album}"` : ""}. Give them ONE nugget — the strongest hook you have — to greet them when the song starts.

${tierGuidanceFast}
${researchSectionFast}

Write ONE artist-kind nugget about ${artist}. It must pass the SWAP TEST: the headline is useless if you could swap in another artist's name and the sentence still works.

Return JSON ONLY (no preamble, no markdown):
{
  "nuggets": [
    {
      "headline": "<single complete-fact sentence, sentence case, names ${artist} explicitly>",
      "text": "<1-3 sentences of context — who/where/what-happened-next>",
      "kind": "artist",
      "listenFor": false,
      "source": {
        "type": "${sparseFast ? 'catalog' : 'article'}",
        "title": "<source title from [CIT N], or '${artist} — primary platform' for catalog>",
        "publisher": "<source publisher (must appear in [CIT N]), or 'MusicNerd' for catalog>",
        ${sparseFast ? '' : '"citIndex": <integer matching the [CIT N] you cited>,'}
        "quoteSnippet": ""
      }
    }
  ]
}

Do not invent URLs. Do not invent publishers. Do not invent quotes.`;

      // Pre-build the cache key + a catalog-grounded synthetic nugget
      // so EVERY failure path below can fall back to caching it. Pete's
      // hard requirement: a pink ring on the rail means there's a
      // nugget waiting on tap. Returning empty broke that promise.
      const fastUri = safeSpotifyTrackId ? `spotify:track:${safeSpotifyTrackId}`
        : safeAppleTrackId ? `apple:song:${safeAppleTrackId}` : "";
      const fastTrackId = `real::${artist}::${title}::::${fastUri}`;
      const fastDbCacheKey = nuggetCacheKey({ artist, title, tier });
      const fastSourceId = `ai-src-${fastTrackId}-L1-0`;
      const fastNuggetId = `ai-nug-${fastTrackId}-L1-0`;

      async function buildSyntheticCacheRow(reasonLog: string) {
        console.warn(`[firstNuggetOnly] No supported fact: ${reasonLog}`);
        return new Response(JSON.stringify({ nuggets: [], sources: {}, partial: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const FIRST_TIMEOUT_MS = 25_000;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), FIRST_TIMEOUT_MS);
      let firstNugget: any = null;
      try {
        const res = await geminiGenerate(MODELS.fast, {
            contents: [{ role: "user", parts: [{ text: fastPrompt }] }],
            generationConfig: { temperature: sparseFast ? 0.55 : 0.7, responseMimeType: "application/json" },
          }, { signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) {
          console.warn(`[firstNuggetOnly] Gemini ${res.status}:`, await res.text().catch(() => ""));
          return buildSyntheticCacheRow(`gemini ${res.status}`);
        }
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
        const parsed = JSON.parse(cleaned);
        firstNugget = Array.isArray(parsed?.nuggets) && parsed.nuggets[0] ? parsed.nuggets[0] : null;
      } catch (e) {
        clearTimeout(timer);
        if ((e as Error)?.name === "AbortError") {
          console.warn(`[firstNuggetOnly] Gemini timed out after ${FIRST_TIMEOUT_MS}ms for ${artist} - ${title}`);
        } else {
          console.warn(`[firstNuggetOnly] failed for ${artist} - ${title}:`, e);
        }
        return buildSyntheticCacheRow("gemini threw");
      }

      if (!firstNugget || !firstNugget.headline || !firstNugget.text) {
        return buildSyntheticCacheRow("gemini returned empty");
      }

      // 3. Resolve a real URL from Exa citations (if any) using the
      //    same logic as the main pipeline. No Google fallback.
      let resolvedUrl = "";
      let resolvedTitle = firstNugget.source?.title || "";
      let resolvedVerified = false;
      const firstCitIndex = toCitIndex(firstNugget.source?.citIndex);
      if (firstExaCitations.length && firstCitIndex != null) {
        const cit = firstExaCitations.find((c) => c.citIndex === firstCitIndex);
        if (cit) { resolvedUrl = cit.url; resolvedTitle = cit.title || resolvedTitle; resolvedVerified = true; }
      }

      // 4. Source-filter check — same rejection rules as the main path.
      const sType = (firstNugget.source?.type || "").toLowerCase();
      const sPub = (firstNugget.source?.publisher || "").toLowerCase();
      const sUrl = resolvedUrl.toLowerCase();
      const SEARCH_URL_RX = /\b(google\.[a-z.]+\/search|bing\.com\/search|duckduckgo\.com|search\.yahoo\.com)\b/i;
      const isCatalog = isCatalogSource(sType, sPub);
      const reject =
        sType === "internal-data" || sType === "internal_data" || sType === "database" || sType === "editorial" ||
        HALLUCINATED_PUBLISHERS.some((hp) => sPub.includes(hp)) ||
        (sUrl && SEARCH_URL_RX.test(sUrl)) ||
        (!sUrl && !!sPub && !isCatalog);
      if (reject) {
        console.warn(`[firstNuggetOnly] Rejected hallucinated source for ${artist} - ${title}: type=${sType} pub=${sPub} url=${sUrl || "(empty)"}`);
        return buildSyntheticCacheRow("source rejected");
      }

      const [verifiedFirst] = await verifyFactSources([{ ...firstNugget, source: { ...firstNugget.source, url: resolvedUrl } }], {
        googleKey: GOOGLE_AI_API_KEY, exaKey: Deno.env.get("EXA_API_KEY"),
        pages: firstExaCitations.filter(c => c.text).map(c => ({ url: c.url, title: c.title, text: c.text! })),
      });
      if (!verifiedFirst) return buildSyntheticCacheRow("no supporting source");

      // 5. Build cache row. Single nugget at timestamp 0 so the
      //    client's cache-hit reveal lands the moment the song starts.
      //    Reuses the fastTrackId / fastDbCacheKey / fastSourceId /
      //    fastNuggetId computed earlier so the synthetic-fallback path
      //    and the real-content path write to the same key.
      const cacheNuggets = [{
        id: fastNuggetId, trackId: fastTrackId, timestampSec: 0, durationMs: 7000,
        headline: firstNugget.headline,
        text: firstNugget.text,
        kind: "artist",
        listenFor: false,
        sourceId: fastSourceId,
      }];
      const cacheSources: Record<string, unknown> = {
        [fastSourceId]: {
          id: fastSourceId,
          type: sparseFast ? "catalog" : (firstNugget.source?.type || "article"),
          title: verifiedFirst.source.title || "",
          publisher: verifiedFirst.source.publisher || "",
          url: resolvedUrl,
          verified: true,
          citation: verifiedFirst.source.citation,
        },
        // Mark the row as a "first-only" partial so Listen knows to fire
        // the full pipeline AFTER tap to fill in the remaining nuggets.
        _firstNuggetOnly: true,
      };

      if (cacheAdminClient) {
        try {
          await cacheAdminClient.from("nugget_cache").upsert(
            { track_id: fastDbCacheKey, nuggets: cacheNuggets, sources: cacheSources, status: "ready" },
            { onConflict: "track_id" },
          );
        } catch (e) {
          console.warn(`[firstNuggetOnly] cache upsert failed for ${fastDbCacheKey}:`, e);
        }
      }

      console.log(`[firstNuggetOnly] ${artist} - ${title} done in ${Date.now() - t0}ms (sparse=${sparseFast})`);
      return new Response(JSON.stringify({ nuggets: cacheNuggets, sources: cacheSources, partial: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Standard nugget generation ──────────────────────────────────
    console.time("[Timing] TOTAL");
    const FUNCTION_TIMEOUT_MS = 90_000;
    const functionStartTime = Date.now();
    const _timings: Record<string, number> = {};
    const _ts = (label: string) => { _timings[`_start_${label}`] = Date.now(); };
    const _te = (label: string) => { const s = _timings[`_start_${label}`]; if (s) { _timings[label] = Date.now() - s; delete _timings[`_start_${label}`]; } };
    const checkTimeout = () => {
      if (Date.now() - functionStartTime > FUNCTION_TIMEOUT_MS) {
        throw new Error(`Function timeout: exceeded ${FUNCTION_TIMEOUT_MS / 1000}s`);
      }
    };
    const EXA_API_KEY = Deno.env.get("EXA_API_KEY");
    let exaPromptContext: string | undefined;
    let exaCitations: ExaCitation[] | undefined;
    // The artist's albums and songs from Spotify, used to keep pages about a
    // same-named artist out of the writer's source passages.
    let knownWorks: string[] = [];
    // Strict-filtered citations: only those mentioning the artist name.
    // Used for images and external links to prevent wrong-person contamination.
    let exaCitationsStrict: ExaCitation[] = [];
    // Track whether track/discovery searches were skipped (for Gemini prompt guidance)
    let trackSearchSkipped = false;
    let discoverySearchSkipped = false;

    // Fetch artist info in parallel with Exa Phase 1. Apple users route
    // through fetchAppleArtistInfo (which uses Apple's catalog API);
    // everyone else falls through to the Spotify path. The returned shape
    // is identical so downstream code (prompt building, Exa strategy
    // selection via `followers`) doesn't need to branch on service.
    //
    // If the frontend ever sends BOTH a Spotify and Apple track ID, Apple
    // takes priority — the track ID for the active service matches the
    // running playback engine, so Apple winning is the correct default.
    // The frontend currently sends only one URI per request (mutually
    // exclusive in useAINuggets.ts), so this branch is never exercised in
    // production, but the precedence is documented for future robustness.
    const artistInfoPromise = safeAppleTrackId
      ? fetchAppleArtistInfo(artist, safeAppleTrackId)
      : fetchSpotifyArtistInfo(artist, safeSpotifyTrackId);
    const lastFmSimilarPromise = fetchLastFmSimilarArtists(artist);
    const lastFmTagsPromise = fetchLastFmArtistTags(artist);

    // ── Adaptive Exa Search: Two-Phase Strategy ──────────────────────
    // Phase 1: Artist search + Spotify (in parallel) — provides popularity signal
    // Phase 2: Conditional track/discovery/2nd-artist searches based on Phase 1 results
    if (EXA_API_KEY) {
      console.log(`[Exa] Adaptive search for "${artist} - ${title}" (${tier} tier, listen #${safeListenCount})`);
      const angles = pickAngles(tier, safeListenCount);
      const questions = buildExaQuestions(artist, title, album, tier, angles);

      // ── Phase 1: Scout — artist search + Spotify in parallel ──────
      console.time("[Timing] Exa Phase 1"); _ts("exaPhase1");
      const artistSearchPromise = searchExaPages(questions.artistQ, "artist", EXA_API_KEY, CITATION_GROUP.ARTIST, [artist]);

      const [artistSearchResult, phase1SpotifyInfo] = await Promise.all([
        artistSearchPromise,
        artistInfoPromise,
      ]);
      console.timeEnd("[Timing] Exa Phase 1"); _te("exaPhase1");
      checkTimeout();

      let artistAnswer = artistSearchResult;
      knownWorks = [title, album ?? "", ...(phase1SpotifyInfo?.albumNames ?? []), ...(phase1SpotifyInfo?.topTrackNames ?? [])].filter(Boolean);
      const followers = phase1SpotifyInfo?.followers || 0;
      let nameCollisionDetected = false;

      // ── Name collision detection ──────────────────────────────────────
      console.time("[Timing] Name collision check"); _ts("nameCollision");
      // If Spotify resolved the correct artist (via track ID), cross-check
      // whether the Exa results actually discuss that artist's work.
      // If the results mention the name but none of the known discography,
      // a name collision is likely — retry with album in includeText.
      if (album && artistAnswer.answer && phase1SpotifyInfo) {
        const ansLower = artistAnswer.answer.toLowerCase();
        const albumLow = album.toLowerCase();
        const titleLow = title.toLowerCase();
        const spAlbums = (phase1SpotifyInfo.albumNames || []).map(a => a.toLowerCase()).filter(a => a.length > 3);
        const spTracks = (phase1SpotifyInfo.topTrackNames || []).map(t => t.toLowerCase()).filter(t => t.length > 3);
        const mentionsAlbum = albumLow.length > 3 && ansLower.includes(albumLow);
        const mentionsTitle = titleLow.length > 3 && ansLower.includes(titleLow);
        const mentionsKnown = spAlbums.some(a => ansLower.includes(a)) || spTracks.some(t => ansLower.includes(t));

        if (!mentionsAlbum && !mentionsTitle && !mentionsKnown) {
          console.log(`[Exa] Name collision detected — Phase 1 results don't mention album "${album}" or any known tracks. Retrying with album filter.`);
          artistAnswer = await searchExaPages(questions.artistQ, "artist", EXA_API_KEY, CITATION_GROUP.ARTIST, [artist, album]);
          nameCollisionDetected = true;
        }
      }

      const artistStrictCount = filterRelevantCitations(
        artistAnswer.citations, artist, title, "strict"
      ).length;
      const trackMentioned = trackMentionedInResults(artistAnswer, title);
      console.timeEnd("[Timing] Name collision check"); _te("nameCollision");
      checkTimeout();

      console.log(`[Exa] Phase 1 signals: followers=${followers.toLocaleString()}, strictCitations=${artistStrictCount}, trackMentioned=${trackMentioned}`);

      // ── Phase 2: Adaptive search based on signals ──────────────────
      console.time("[Timing] Exa Phase 2"); _ts("exaPhase2");
      const answers: ExaAnswer[] = [];
      let totalCost = artistAnswer.costDollars;
      if (artistAnswer.answer) answers.push(artistAnswer);

      if (followers > 20_000) {
        // STANDARD: well-known artist — run track + discovery searches in parallel
        console.log(`[Exa] Strategy: STANDARD (${followers.toLocaleString()} followers > 20K)`);
        const [trackResult, discoveryResult] = await Promise.allSettled([
          searchExaPages(questions.trackQ, "track", EXA_API_KEY, CITATION_GROUP.TRACK, [artist]),
          searchExaPages(questions.discoveryQ, "discovery", EXA_API_KEY, CITATION_GROUP.DISCOVERY),
        ]);
        for (const r of [trackResult, discoveryResult]) {
          if (r.status === "fulfilled" && r.value.answer) {
            answers.push(r.value);
            totalCost += r.value.costDollars;
          }
        }
      } else if (artistStrictCount >= 2 && trackMentioned) {
        // SEMI-STANDARD: artist has coverage and track is mentioned — track search may find more
        console.log(`[Exa] Strategy: SEMI-STANDARD (${artistStrictCount} strict cites, track "${title}" mentioned in artist results)`);
        const trackResult = await searchExaPages(questions.trackQ, "track", EXA_API_KEY, CITATION_GROUP.TRACK, [artist]);
        if (trackResult.answer) {
          answers.push(trackResult);
          totalCost += trackResult.costDollars;
        }
        discoverySearchSkipped = true;
        console.log(`[Exa] Skipped discovery search — Last.fm similar artists will handle it`);
      } else if (artistStrictCount >= 2) {
        // ARTIST-HEAVY: has artist coverage but track is not mentioned — 2nd broader artist search
        console.log(`[Exa] Strategy: ARTIST-HEAVY (${artistStrictCount} strict cites, track "${title}" NOT mentioned)`);
        const broadQuery = buildBroadArtistQuery(artist);
        const broadInclude = nameCollisionDetected && album ? [artist, album] : [artist];
        // Use the TRACK citIndex range so image grouping treats this as the track group.
        // More results (8) to maximize coverage for mid-tier artists.
        const broadResult = await searchExaPages(broadQuery, "artist-broad", EXA_API_KEY, CITATION_GROUP.TRACK, broadInclude, undefined, { numResults: 8 });
        if (broadResult.answer) {
          answers.push(broadResult);
          totalCost += broadResult.costDollars;
        }
        trackSearchSkipped = true;
        discoverySearchSkipped = true;
        console.log(`[Exa] Skipped track + discovery searches — using 2nd artist search + Last.fm`);
      } else {
        // SPARSE: very little coverage — multi-strategy search to maximize what we find
        console.log(`[Exa] Strategy: SPARSE (${artistStrictCount} strict cites, ${followers.toLocaleString()} followers)`);

        // Run both searches in parallel (they're independent)
        const broadQuery = buildBroadArtistQuery(artist);
        const sparseInclude = nameCollisionDetected && album ? [artist, album] : [artist];
        const keywordQuery = `"${artist}" musician OR artist OR producer OR rapper OR singer`;

        const [broadSettled, keywordSettled] = await Promise.allSettled([
          searchExaPages(broadQuery, "artist-broad", EXA_API_KEY, CITATION_GROUP.TRACK, sparseInclude, undefined, { numResults: 8 }),
          searchExaPages(keywordQuery, "artist-keyword", EXA_API_KEY, CITATION_GROUP.DISCOVERY, undefined, undefined, { numResults: 5, searchType: "keyword" }),
        ]);

        // Strategy A: Broader auto search with more results (catches interview/profile pages)
        const broadResult = broadSettled.status === "fulfilled" ? broadSettled.value : null;
        if (broadResult?.answer) {
          answers.push(broadResult);
          totalCost += broadResult.costDollars;
        }

        // Strategy B: Keyword search fallback — catches exact name matches that neural/auto misses
        const keywordResult = keywordSettled.status === "fulfilled" ? keywordSettled.value : null;
        if (keywordResult?.answer) {
          // Only add if it found different pages than what we already have
          const existingUrls = new Set(answers.flatMap(a => a.citations.map(c => c.url)));
          const newCitations = keywordResult.citations.filter(c => !existingUrls.has(c.url));
          if (newCitations.length > 0) {
            answers.push(keywordResult);
            totalCost += keywordResult.costDollars;
            console.log(`[Exa] Keyword fallback found ${newCitations.length} new pages`);
          } else {
            console.log(`[Exa] Keyword fallback found no new pages`);
          }
        }

        trackSearchSkipped = true;
        discoverySearchSkipped = true;
        console.log(`[Exa] Sparse: ${answers.length} total answer sets, using Gemini knowledge + Last.fm for gaps`);
      }

      console.timeEnd("[Timing] Exa Phase 2"); _te("exaPhase2");
      checkTimeout();

      if (answers.length > 0) {
        const { context, allCitations } = buildExaPromptContext(answers, artist, title, album, phase1SpotifyInfo);
        // Loose filter for prompt context (artist OR title match)
        const filteredCitations = filterRelevantCitations(allCitations, artist, title, "loose");
        // Strict filter for images and external links (artist name must appear)
        exaCitationsStrict = filterRelevantCitations(allCitations, artist, title, "strict");
        exaPromptContext = context;
        exaCitations = filteredCitations;
        console.log(`[Exa] ${answers.length} answers, ${allCitations.length} citations (${filteredCitations.length} loose, ${exaCitationsStrict.length} strict), $${totalCost.toFixed(3)}`);
      } else {
        console.log(`[Exa] No answers returned, falling back to Google grounding`);
      }
    }

    // Start image candidate downloads in parallel with YouTube (they're independent)
    // Use strict-filtered citations for images to avoid wrong-person photos
    console.time("[Timing] Image candidates + YouTube"); _ts("imgAndYT");
    const imageCandidatesPromise = exaCitationsStrict.length
      ? prepareImageCandidates(exaCitationsStrict, artist, safeSpotifyArtistImageUrl)
      : (safeSpotifyArtistImageUrl
          ? prepareImageCandidates([], artist, safeSpotifyArtistImageUrl)
          : Promise.resolve([] as ImageCandidate[]));

    // YouTube search + transcripts only on repeat listens (listenCount >= 2).
    // First listen uses Exa (if configured) or Gemini + Google Search grounding alone.
    let videos: YTVideo[] = [];
    const transcripts = new Map<string, string>();

    if (safeListenCount >= 2) {
      // Step 1: Search YouTube for interviews/breakdowns
      try {
        const searchQuery = `"${artist}" "${title}" interview OR breakdown OR behind the scenes`;
        videos = await searchYouTube(searchQuery, YOUTUBE_API_KEY);
      } catch (e) {
        console.warn("YouTube search skipped:", e);
      }

      console.log(`Found ${videos.length} YouTube videos for "${artist} - ${title}"`);

      // Step 2: Fetch transcripts in parallel (top 3)
      if (videos.length > 0) {
        const results = await Promise.allSettled(
          videos.slice(0, 3).map(async (v) => {
            const t = await fetchTranscript(v.videoId);
            return { videoId: v.videoId, transcript: t };
          })
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value.transcript) {
            transcripts.set(r.value.videoId, r.value.transcript);
          }
        }
      }
      console.log(`Fetched ${transcripts.size} transcripts`);
    } else {
      console.log(`First listen — skipping YouTube search, Gemini + grounding only`);
    }

    // Step 3: Generate nuggets with Gemini + Google Search grounding
    const [imageCandidates, resolvedSpotifyInfo, resolvedLastFmSimilar, resolvedLastFmTags] = await Promise.all([
      imageCandidatesPromise,
      artistInfoPromise,
      lastFmSimilarPromise,
      lastFmTagsPromise,
    ]);
    console.timeEnd("[Timing] Image candidates + YouTube"); _te("imgAndYT");
    checkTimeout();
    if (resolvedSpotifyInfo) {
      console.log(`[Spotify] Genres: ${resolvedSpotifyInfo.genres.join(", ") || "none"}`);
    }
    if (resolvedLastFmSimilar.length > 0) {
      console.log(`[Last.fm] Similar: ${resolvedLastFmSimilar.slice(0, 5).map(a => a.name).join(", ")}`);
    }
    if (resolvedLastFmTags.length > 0) {
      console.log(`[Last.fm] Tags: ${resolvedLastFmTags.join(", ")}`);
    }
    // Detect sparse data based on whether our research actually surfaced
    // the artist — NOT on follower count or any out-of-band signal.
    //
    // Two checks because `exaCitationsStrict` only inspects the title /
    // URL / author of a citation. A press piece with a generic title
    // ("Best indie hip-hop of the week", "Underground spotlight: 2026")
    // can discuss the artist at length in the body but score 0 strict
    // citations, falsely tripping sparse-mode for genuinely-covered
    // artists. We additionally scan the joined snippet text for a body-
    // level mention of the artist name; if it shows up there, we have
    // real research and skip the sparse pivot.
    const artistLowerForSparse = artist.toLowerCase();
    const artistMentionedInBody = !!exaPromptContext &&
      exaPromptContext.toLowerCase().includes(artistLowerForSparse);
    const isSparseData = exaCitationsStrict.length <= 2 && !artistMentionedInBody;
    if (isSparseData) {
      console.log(`[SparseData] Only ${exaCitationsStrict.length} strict citations and no body-text mention — enabling conservative mode`);
    } else if (exaCitationsStrict.length <= 2 && artistMentionedInBody) {
      console.log(`[SparseData] ${exaCitationsStrict.length} strict citations but body text mentions "${artist}" — keeping full mode`);
    }

    // Check SSE early — if the client wants SSE, we skip the batch Writer and
    // generate nuggets one-at-a-time inside the streaming response instead.
    const wantsSSE = (req.headers.get("accept") || "").includes("text/event-stream");

    let rawNuggets: any[];
    let groundingChunks: any[];
    let artistSummary = "";
    let noTrackData = false;

    if (!wantsSSE) {
    // ── Batch path (non-SSE JSON response) — unchanged ──────────────
    console.time("[Timing] Gemini (Curator + Writer)"); _ts("gemini");
    try {
      const _tracker = { ts: _ts, te: _te };
      const result = await generateWithGemini(
        artist, title, album, videos, transcripts, GOOGLE_AI_API_KEY, safeListenCount, safePreviousNuggets, tier, safeTopArtists, safeTopTracks,
        exaPromptContext, exaCitations, imageCandidates, isSparseData, resolvedSpotifyInfo, resolvedLastFmSimilar, resolvedLastFmTags,
        trackSearchSkipped, discoverySearchSkipped, _tracker, safeCollaborators,
      );
      rawNuggets = result.nuggets;
      groundingChunks = result.groundingChunks;
      artistSummary = result.artistSummary;
      noTrackData = !!result.noTrackData;
    } catch (e) {
      if (e instanceof RecitationError) {
        console.log("Retrying without transcripts to avoid RECITATION block...");
        const result = await generateWithGemini(
          artist, title, album, videos, new Map(), GOOGLE_AI_API_KEY, safeListenCount, safePreviousNuggets, tier, safeTopArtists, safeTopTracks,
          exaPromptContext, exaCitations, imageCandidates, isSparseData, resolvedSpotifyInfo, resolvedLastFmSimilar, resolvedLastFmTags,
          trackSearchSkipped, discoverySearchSkipped, { ts: _ts, te: _te }
        );
        rawNuggets = result.nuggets;
        groundingChunks = result.groundingChunks;
        artistSummary = result.artistSummary;
        noTrackData = !!result.noTrackData;
      } else {
        throw e;
      }
    }
    console.timeEnd("[Timing] Gemini (Curator + Writer)"); _te("gemini");
    } else {
      // SSE path: rawNuggets populated inside the streaming IIFE below.
      // groundingChunks starts empty but is populated incrementally as
      // each per-nugget Writer call returns grounding metadata.
      rawNuggets = [];
      groundingChunks = [];
    }
    checkTimeout();

    console.log(`[Grounding] ${groundingChunks.length} chunks for "${artist} - ${title}":`,
      groundingChunks.map((c: any) => ({ title: c?.web?.title, uri: c?.web?.uri })));

    // Enforce kind order: [artist, track|context, discovery]
    // Gemini sometimes returns wrong kinds — force them based on position.
    // Slot 2 accepts either "track" or "context" (writer's choice).
    if (rawNuggets.length >= 1 && rawNuggets[0].kind !== "artist") {
      console.log(`[KindFix] Nugget 0: "${rawNuggets[0].kind}" → "artist"`);
      rawNuggets[0].kind = "artist";
    }
    if (rawNuggets.length >= 2 && rawNuggets[1].kind !== "track" && rawNuggets[1].kind !== "context") {
      const fallbackKind = noTrackData ? "context" : "track";
      console.log(`[KindFix] Nugget 1: "${rawNuggets[1].kind}" → "${fallbackKind}"`);
      rawNuggets[1].kind = fallbackKind;
    }
    if (rawNuggets.length >= 3 && rawNuggets[2].kind !== "discovery") {
      console.log(`[KindFix] Nugget 2: "${rawNuggets[2].kind}" → "discovery"`);
      rawNuggets[2].kind = "discovery";
    }
    // Update noTrackData based on what the writer actually chose
    if (rawNuggets.length >= 2) {
      noTrackData = rawNuggets[1].kind === "context";
    }

    // Sanitize sentinel values Gemini may return for imageSearchQuery / imageCaption
    const SENTINEL_VALUES = new Set(["omit", "none", "n/a", "null", "skip", ""]);
    const isSentinel = (v?: string) => !v || SENTINEL_VALUES.has(v.toLowerCase().trim());
    for (const n of rawNuggets) {
      if (isSentinel(n.imageSearchQuery)) n.imageSearchQuery = undefined;
      if (isSentinel(n.imageCaption)) n.imageCaption = undefined;
      // A subject the card never names would picture someone the reader
      // can't place; drop it so the query is rebuilt from the copy.
      if (isSubjectImageQuery(n.imageSearchQuery, artist) && !copyNamesImageSubject(n.imageSearchQuery, `${n.headline ?? ""} ${n.text ?? ""}`)) {
        console.log(`[Image] Dropping subject "${n.imageSearchQuery}" — not named in the nugget copy`);
        n.imageSearchQuery = undefined;
      }
    }

    // Step 3.5: Resolve images for each nugget
    // Priority: 1) Gemini visually selected image (selectedImageLabel) — multimodal inspection
    //           2) Gemini text-selected Exa image (selectedImageUrl) — URL-based fallback
    //           3) Wikipedia/Commons via Gemini's imageSearchQuery — specific thing search
    //           4) Exa citation fallback — any unused Exa image from same group
    //           5) Frontend falls back to Spotify album art
    // Compares photos, not URL strings: one Apple photo at two sizes is one image.
    const usedImageUrls = new ImageKeySet();
    let artistReferencePromise: Promise<ImageData | null> | null = null;
    const artistReference = () =>
      (artistReferencePromise ??= safeSpotifyArtistImageUrl ? fetchImageAsBase64(safeSpotifyArtistImageUrl) : Promise.resolve(null));

    // Build label→URL map from image candidates for multimodal resolution
    const imageLabelMap = new Map<string, { sourceUrl: string; citTitle: string }>();
    for (const c of imageCandidates) {
      imageLabelMap.set(c.label, { sourceUrl: c.sourceUrl, citTitle: c.citTitle });
    }

    // First pass: resolve image labels (multimodal) or selectedImageUrl (text-only fallback)
    for (let i = 0; i < rawNuggets.length; i++) {
      // Multimodal path: Gemini visually selected an image by label
      const selectedLabel = rawNuggets[i].selectedImageLabel;
      if (selectedLabel && imageLabelMap.has(selectedLabel)) {
        const { sourceUrl, citTitle } = imageLabelMap.get(selectedLabel)!;
        if (!usedImageUrls.has(sourceUrl) && !isGarbageImage(sourceUrl)) {
          rawNuggets[i]._resolvedImageUrl = sourceUrl;
          rawNuggets[i]._resolvedImageTitle = rawNuggets[i].imageCaption || citTitle;
          usedImageUrls.add(sourceUrl);
          console.log(`[Image] Gemini visually selected ${selectedLabel} for nugget ${i}: ${sourceUrl}`);
          continue;
        }
      }

      // Legacy text-only fallback: Gemini guessed from URL text
      const selectedUrl = rawNuggets[i].selectedImageUrl;
      if (selectedUrl && !usedImageUrls.has(selectedUrl) && !isGarbageImage(selectedUrl) && isActualImageUrl(selectedUrl)) {
        rawNuggets[i]._resolvedImageUrl = selectedUrl;
        rawNuggets[i]._resolvedImageTitle = rawNuggets[i].imageCaption || "";
        usedImageUrls.add(selectedUrl);
        console.log(`[Image] Gemini selected Exa image for nugget ${i}: ${selectedUrl}`);
      } else if (selectedUrl && !isActualImageUrl(selectedUrl)) {
        console.log(`[Image] Rejected non-image URL for nugget ${i}: ${selectedUrl}`);
      }
    }

    // Genre context for Wikipedia disambiguation (e.g., "Stardust French house musician" vs "Stardust musician" → Alvin Stardust)
    const genreCtx = resolvedLastFmTags.length > 0 ? ` ${resolvedLastFmTags[0]}` : "";

    // Second pass: for nuggets without a Gemini-selected image, search Wikipedia/Commons
    for (const n of rawNuggets) {
      if (n._resolvedImageUrl) continue;
      if (!n.imageSearchQuery) {
        // Generate fallback search queries — try to extract specific subjects from nugget text
        const text = (n.text || "") + " " + (n.headline || "");

        if (n.kind === "discovery") {
          // For discovery: cascading extraction to find the recommended artist name
          let discoveredArtist: string | undefined;

          // 1. Expanded verb-first regex — covers "check out", "try", "seek out", etc.
          const recMatch = text.match(/(?:check out|explore|listen to|hear|dive into|recommend|try|seek out|discover|look into|start with)\s+(?:the\s+)?(?:work of\s+)?(?:the\s+)?([A-Z][\w\s'.&-]+?)(?:\s*[,.'!?]|\s+(?:is|has|was|who|whose|crafts|creates|offers|shares|brings|excels|operates|started|hails|comes|emerged|built|released|dropped|debuted|blends|fuses|channels|draws))/i);
          if (recMatch) discoveredArtist = recMatch[1].trim();

          // 2. Extract from imageSearchQuery if Gemini set it (often "ArtistName musician")
          if (!discoveredArtist && n.imageSearchQuery) {
            const iqMatch = n.imageSearchQuery.match(/^(.+?)\s+musician$/i);
            if (iqMatch) discoveredArtist = iqMatch[1].trim();
          }

          // 3. Extract from headline — discovery headlines often lead with the artist name
          if (!discoveredArtist && n.headline) {
            // Match a capitalized name at the start of the headline (up to a dash, colon, or verb)
            const hlMatch = n.headline.match(/^([A-Z][\w\s'.&-]{1,30}?)(?:\s*[—–:\-]|\s+(?:Is|Has|Was|Shares|Brings|Channels|Blends|Started|Built))/);
            if (hlMatch && hlMatch[1].trim().toLowerCase() !== artist.toLowerCase()) {
              discoveredArtist = hlMatch[1].trim();
            }
          }

          n.imageSearchQuery = discoveredArtist ? `${discoveredArtist}${genreCtx} musician` : `${artist} related artists`;

          // Build connection-aware caption if we have the artist name
          if (discoveredArtist) {
            // Try to extract a connection reason from the nugget text
            const connectionMatch = text.match(/(?:share[sd]?\s+(?:the\s+same\s+|a\s+)?(?:label|producer|scene|city|roots|lineage|sound)|same\s+(?:label|producer|scene|city)|confirmed\s+influence|collaborated\s+with|worked\s+with|produced\s+by\s+the\s+same|from\s+the\s+same\s+(?:scene|city|label|crew)|both\s+(?:signed|from|based|rooted))[^.;]*/i);
            n.imageCaption = connectionMatch
              ? `${discoveredArtist} — ${connectionMatch[0].trim().toLowerCase()}`
              : discoveredArtist;
          }
          // If extraction failed entirely, leave imageCaption undefined so line 2543's
          // fallback chain (_resolvedImageTitle → headline) provides a real caption
        } else {
          // For artist/track nuggets: look for specific subjects (people, instruments, places, gear)
          const personMatch = text.match(/(?:engineer|producer|drummer|guitarist|bassist|collaborator|designer|director)\s+([A-Z][\w\s'.]+?)(?:\s*[,.]|\s+(?:who|has|was|is|reveals|confirms|stated))/i);
          const gearMatch = text.match(/\b((?:Fender|Gibson|Moog|Roland|Korg|Yamaha|Neve|SSL|Toft|Ondes Martenot|Rhodes|Wurlitzer|Mellotron|Prophet|Juno|Jupiter|TR-808|TR-909|MPC|SP-404|Fairlight|Synclavier)[\w\s-]*(?:Stratocaster|Telecaster|Les Paul|SG|ES-335|Minimoog|Jazzmaster|Jaguar|Mustang|Bass|Piano|Synthesizer|Synth|Drum Machine|Sampler|Console|Desk)?)/i);
          const placeMatch = text.match(/\b(Abbey Road Studios?|Electric Lady Studios?|Sunset Sound|Sound City|Muscle Shoals|Trident Studios?|Olympic Studios?|AIR Studios?|Rockfield Studios?|Glastonbury|Ether Festival|Madison Square Garden|Royal Albert Hall|Wembley|Red Rocks)\b/i);
          const albumArtMatch = text.match(/album (?:art|cover|sleeve|artwork)/i);

          if (personMatch) {
            n.imageSearchQuery = `${personMatch[1].trim()}`;
            n.imageCaption = n.imageCaption || personMatch[1].trim();
          } else if (gearMatch) {
            n.imageSearchQuery = gearMatch[1].trim();
            n.imageCaption = n.imageCaption || gearMatch[1].trim();
          } else if (placeMatch) {
            n.imageSearchQuery = placeMatch[1].trim();
            n.imageCaption = n.imageCaption || placeMatch[1].trim();
          } else if (albumArtMatch) {
            n.imageSearchQuery = `${album || title} album cover ${artist}`;
            n.imageCaption = n.imageCaption || `${album || title} album artwork`;
          } else if (n.kind === "artist") {
            // Include album/genre for disambiguation when artist names may collide
            const albumHint = album ? ` "${album}"` : "";
            n.imageSearchQuery = `${artist}${albumHint}${genreCtx} musician`;
            n.imageCaption = n.imageCaption || artist;
          } else {
            n.imageSearchQuery = `${artist} "${title}" song`;
            n.imageCaption = n.imageCaption || `${title} by ${artist}`;
          }
        }
      }
    }

    // ── Shared helpers for both SSE and JSON paths ─────────────────────

    // Helper: strip leaked citation markers like [CIT 0], [CIT 1, CIT 2] from text
    const stripCitMarkers = (s: string) => s.replace(/\s*\[CIT\s*\d+(?:\s*,\s*CIT\s*\d+)*\]/gi, "").trim();
    // Helper: clean malformed image URLs
    const cleanImageUrl = (url: string) => url.replace(/\]\(https?:\/\/.*$/, "").replace(/[)\]}>'"\\]+$/, "");
    // Filter grounding chunks once for reuse
    const realChunks = groundingChunks.filter((chunk: any) => {
      const uri = (chunk?.web?.uri || "").toLowerCase();
      const chunkTitle = (chunk?.web?.title || "").toLowerCase();
      return uri && !chunkTitle.includes("vertex ai") && !chunkTitle.includes("grounding api");
    });

    function assembleNugget(n: any, i: number) {
      const source = n.source || {};
      let headline = stripCitMarkers(n.headline || "");
      const text = stripCitMarkers(n.text || "");
      // Last-resort headline from body text (same logic as validator)
      if (!headline && text) {
        headline = generateHeadlineFromText(text);
      }
      const result: any = {
        headline,
        text,
        kind: n.kind,
        listenFor: n.listenFor,
        source: {
          type: source.type || "article",
          title: source.title || `${title} by ${artist}`,
          publisher: source.publisher || "Unknown",
          quoteSnippet: source.quoteSnippet || "",
          locator: source.locator,
        },
      };
      // Other artists the copy names (collaborators, influences,
      // recommendations): the app links each to its artist page.
      const linked = mentionedArtists(n.mentionedArtists, `${headline} ${text}`, [artist]);
      if (linked.length) result.mentionedArtists = linked;
      // Contextual image
      if (n._resolvedImageUrl) {
        const cleaned = cleanImageUrl(n._resolvedImageUrl);
        if (isActualImageUrl(cleaned) || cleaned.includes("wikipedia.org") || cleaned.includes("wikimedia.org")) {
          result.imageUrl = cleaned;
          result.imageCaption = (!isSentinel(n.imageCaption) ? n.imageCaption : undefined) || n._resolvedImageTitle || n.headline;
        }
      }
      // Exa citation resolution
      const citIndex = toCitIndex(source.citIndex);
      if (exaCitations?.length && citIndex != null) {
        const cit = exaCitations.find((c) => c.citIndex === citIndex);
        if (cit) {
          result.source.url = cit.url;
          if (cit.title) result.source.title = cit.title;
          result.source.verified = true;
        }
      }
      // A model URL is usable only if it exactly identifies a retrieved source.
      // Publisher/hostname/name similarity must never choose a citation.
      if (!result.source.url && source.sourceUrl) {
        const exact = exaCitations?.find(c => c.url === source.sourceUrl);
        const grounded = realChunks.find((c: any) => c.web?.uri === source.sourceUrl);
        if (exact) { result.source.url = exact.url; result.source.title = exact.title; }
        else if (grounded) { result.source.url = grounded.web.uri; result.source.title = grounded.web.title; }
      }
      if (source.type === "youtube" && Number.isInteger(source.videoIndex)) {
        const video = videos[source.videoIndex];
        if (video && transcripts.get(video.videoId)) {
          result.source.url = `https://www.youtube.com/watch?v=${video.videoId}`;
          result.source.embedId = video.videoId;
        }
      }
      result.source.verified = false; // Only document verification below can set this.
      return result;
    }

    const citationOptions = {
      deadline: functionStartTime + FUNCTION_TIMEOUT_MS,
      googleKey: GOOGLE_AI_API_KEY, exaKey: Deno.env.get("EXA_API_KEY"),
      pages: [
        ...(exaCitations ?? []).filter(c => c.text).map(c => ({ url: c.url, title: c.title, text: c.text! })),
        ...videos.filter(v => transcripts.has(v.videoId)).map(v => ({ url: `https://www.youtube.com/watch?v=${v.videoId}`, title: v.title, text: transcripts.get(v.videoId)! })),
      ],
    };

    function buildExternalLinks() {
      const links: { label: string; url: string }[] = [];
      if (exaCitationsStrict.length) {
        const seenDomains = new Set<string>();
        for (const cit of exaCitationsStrict) {
          try {
            const domain = new URL(cit.url).hostname.replace(/^www\./, "");
            if (!seenDomains.has(domain) && links.length < 5) { seenDomains.add(domain); links.push({ label: cit.title || domain, url: cit.url }); }
          } catch {}
        }
      }
      if (!links.some(l => l.url.includes("wikipedia.org"))) {
        const wikiCit = exaCitations?.find(c => c.url.includes("wikipedia.org") && c.title.toLowerCase().includes(artist.toLowerCase()));
        if (wikiCit) links.push({ label: `${artist} — Wikipedia`, url: wikiCit.url });
      }
      return links;
    }

    // ── SSE: progressive per-nugget generation + streaming ─────────────
    // wantsSSE was checked earlier — batch Writer was skipped.
    if (wantsSSE) {
      console.log("[SSE] Progressive streaming — generating nuggets one at a time");
      const encoder = new TextEncoder();
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;

          // start() is synchronous per the ReadableStream spec — wrap the
          // async generation in an IIFE so we can return immediately with
          // the stream wired up, and emit events as work completes.
          (async () => {
            try {
              // ── Step 1: Run Curator (same as batch path) ──
              // Bounded so a slow/hanging Curator can't starve the SSE stream —
              // if it exceeds the budget, fall through to the direct path.
              _ts("curator");
              let curatedFacts: any = null;
              if (exaPromptContext) {
                const CURATOR_TIMEOUT_MS = 20_000;
                try {
                  curatedFacts = await Promise.race([
                    curateResearch(artist, title, album, exaPromptContext, "", GOOGLE_AI_API_KEY, resolvedSpotifyInfo),
                    new Promise<never>((_, reject) =>
                      setTimeout(() => reject(new Error(`Curator timeout (${CURATOR_TIMEOUT_MS}ms)`)), CURATOR_TIMEOUT_MS)
                    ),
                  ]);
                } catch (e) {
                  console.warn("[SSE] Curator failed, proceeding with direct path:", e);
                }
              }
              _te("curator");

              // ── Step 2: Build shared research context ──
              const tierConfig = TIER_CONFIG[tier];
              const researchBlock = curatedFacts ? [
                `ARTIST ORIGIN: ${curatedFacts.artistOrigin}`,
                curatedFacts.artistBio ? `BIO: ${curatedFacts.artistBio}` : "",
                curatedFacts.artistFacts.length > 0
                  ? `\nVERIFIED ARTIST FACTS:\n${curatedFacts.artistFacts.map((f: string) => `- ${f}`).join("\n")}`
                  : "",
                curatedFacts.trackFacts.length > 0
                  ? `\nVERIFIED TRACK FACTS ("${title}"):\n${curatedFacts.trackFacts.map((f: string) => `- ${f}`).join("\n")}`
                  : `\nNo verified facts exist specifically about "${title}".`,
                curatedFacts.keyCollaborators.length > 0
                  ? `\nCOLLABORATORS:\n${curatedFacts.keyCollaborators.map((c: string) => `- ${c}`).join("\n")}`
                  : "",
              ].filter(Boolean).join("\n") : "";

              // Same hard citation rules as the batch path. Without these,
              // Gemini freely cites publications it knows from training
              // data ("Attack Magazine 2017 interview") that aren't in
              // the actual research, producing nuggets whose sources
              // can't be resolved to a real URL — and historically
              // shipped "View Source" links that pointed at Google.
              const citationRulesBlock = `

CITATION RULES — HARD constraints:
1. Every nugget's source.citIndex MUST point to a real [CIT N] in the research above. No citIndex → no nugget.
2. source.publisher MUST literally appear in the [CIT N] you reference. Do NOT name a publisher (Attack Magazine, Pitchfork, etc.) you "know" elsewhere unless it's in the cited [CIT N].
3. Do NOT name specific years, quotes, people, or interviews unless they appear verbatim in the cited [CIT N] text.
4. If the only honest citation is the artist's own platform (Bandcamp/Spotify/their site), use that — don't dress it up as journalism.
5. If research is too thin to support a fact with two verifiable anchors, return fewer nuggets rather than fabricate.

Do not invent URLs. Do not invent publishers. Do not invent years or quotes.`;
              // Every story is checked word for word against the one page it
              // cites, so the writer works from those pages, not from
              // summaries of them. The brief only suggests what is worth telling.
              // Only use the discography filter when Spotify supplied one;
              // title and album alone would drop ordinary artist profiles.
              const passageSources = usablePassageSources(exaCitations ?? [], knownWorks.length > 2 ? knownWorks : []);
              const sourcePassages = buildSourcePassages(passageSources);
              console.log(`[Passages] ${passageSources.length} of ${(exaCitations ?? []).length} sources usable (discography filter ${knownWorks.length > 2 ? `on, ${knownWorks.length} works` : "off"})`);
              const toldExcerpts: string[] = [];
              const passageRulesBlock = sourcePassages ? `

SOURCE PASSAGES (the only material a story may state; cite one by its [CIT N]):
${sourcePassages}

WRITING TO THE SOURCE — every story is checked against the single [CIT N] passage it cites and is thrown away if any part is not stated there:
- The headline AND every sentence of the text must each be stated in that one passage, about this same artist or recording. Each sentence is checked for its own quote, including listening suggestions and closing lines.
- Only cite a [CIT N] listed in SOURCE PASSAGES.
- Do not add dates, numbers, places, names, causes, motives, praise, superlatives or adjectives the passage does not use.
- Do not claim a connection, influence or legacy between people or works unless the passage states it.
- Write in English; translate passages in other languages. Don't copy a passage's sentences or an article's headline word for word.
- Replace relative times ("four years ago", "this year", "recently") with the year when the passage gives it; otherwise leave the time out.
- The brief above can suggest which story to tell, but only tell it in the words of a passage that says it.
- If no passage supports the story you are asked for, tell a different true detail from a passage rather than stretching one.` : "";
              const researchSection = (researchBlock
                ? `RESEARCH BRIEF (verified):\n${researchBlock}${citationRulesBlock}`
                : (exaPromptContext ? `RESEARCH MATERIAL (cite by [CIT N] index):\n${exaPromptContext}${citationRulesBlock}` : "")) + passageRulesBlock;

              const prevHeadlines = [...safePreviousNuggets];
              const generatedHeadlines: string[] = [];

              // ── Step 3: Define the nugget kinds ──
              // Tier-scaled output:
              //   casual = 3 (1 artist, 1 track, 1 discovery)
              //   curious = 6 (2 artist, 2 track, 2 discovery)
              //   nerd = 9 (3 artist, 3 track, 3 discovery)
              // Each kind generates sequentially; subsequent same-kind
              // nuggets see prior `generatedHeadlines` in the
              // nonRepeat block, so Gemini picks a different angle.
              // Cost: more calls = longer wall time at higher tiers,
              // but SSE streams nuggets as they land so the user sees
              // the first appear quickly.
              const NUGGETS_PER_KIND: Record<Tier, number> = {
                casual: 1,
                curious: 2,
                nerd: 3,
              };
              const perKind = NUGGETS_PER_KIND[tier];
              const baseDefs = [
                { kind: "artist", focus: tierConfig.artistFocus, listenFor: false, includeArtistSummary: true },
                { kind: "track", focus: tierConfig.trackFocus, listenFor: true, includeArtistSummary: false },
                { kind: "discovery", focus: tierConfig.discoveryFocus, listenFor: false, includeArtistSummary: false },
              ];
              // Expand per kind, tagging variant index so the prompt can
              // ask for a distinct angle on the second/third pass.
              // Only the FIRST artist-kind def carries includeArtistSummary
              // so we don't generate the bio block N times per call.
              const nuggetDefs = baseDefs.flatMap((d, baseIdx) =>
                Array.from({ length: perKind }, (_, variantIdx) => ({
                  ...d,
                  variantIdx,
                  variantTotal: perKind,
                  baseIdx, // stable citation-group anchor (artist=0, track=1, discovery=2)
                  includeArtistSummary: d.includeArtistSummary && variantIdx === 0,
                })),
              );

              let streamedIndex = 0;
              const streamedNuggets: any[] = [];
              let sseArtistSummary = "";

              // ── Step 4: Generate + stream each nugget ──
              // defIdx (not streamedIndex) is the stable citation-group index:
              // if a nugget is skipped by validation, streamedIndex stays put
              // but defIdx keeps advancing, so the next nugget still maps to
              // its correct Exa citation window (artist=0, track=1, discovery=2).
              // Top-ups: the fact check rejects some drafts, so while the
              // listen is short of its count, time remains and there are more
              // passages than stories told, write another story (rotating
              // kinds). The check stays as strict; this only adds attempts.
              const targetCount = nuggetDefs.length;
              let topUps = 0;
              const topUp = () => {
                if (streamedNuggets.length >= targetCount || topUps >= targetCount) return false;
                if (citationOptions.deadline - Date.now() < 25_000) return false;
                if (toldExcerpts.length >= passageSources.length) return false;
                const base = baseDefs[topUps % baseDefs.length];
                const sameKind = nuggetDefs.filter((d) => d.kind === base.kind).length;
                nuggetDefs.push({ ...base, includeArtistSummary: false, variantIdx: sameKind, variantTotal: sameKind + 1, baseIdx: topUps % baseDefs.length });
                topUps++;
                console.log(`[SSE] Top-up ${topUps}: ${streamedNuggets.length}/${targetCount} stories so far, writing another ${base.kind}`);
                return true;
              };
              for (let defIdx = 0; defIdx < nuggetDefs.length || topUp(); defIdx++) {
                if (Date.now() >= citationOptions.deadline - 1000) break;
                const def = nuggetDefs[defIdx];
                _ts(`writer_${def.kind}`);
                const allPrevHeadlines = [...prevHeadlines, ...generatedHeadlines];
                const toldBlock = toldExcerpts.length > 0
                  ? `\nThese source passages have already been told in this listen. Tell a different fact, not one of these:\n${toldExcerpts.map(e => `- "${e.slice(0, 300)}"`).join("\n")}`
                  : "";
                const nonRepeat = allPrevHeadlines.length > 0
                  ? `\nDo NOT repeat or closely rephrase any of these previously shown headlines:\n${allPrevHeadlines.map(h => `- "${h}"`).join("\n")}`
                  : "";

                const singlePrompt = `${CONSTITUTION_PREAMBLE}

You are a music journalist. The listener is PLAYING "${title}" by ${artist}${album ? ` from "${album}"` : ""} RIGHT NOW.

${researchSection}

VOICE: ${tierConfig.tone}
${tierConfig.assumedKnowledge}

${buildWriterNonNegotiables(artist)}

SOURCES: Match facts to [CIT N] citations via "citIndex". Do not invent URLs.
${nonRepeat}${toldBlock}

TASK: Generate exactly ONE "${def.kind}" nugget.
${def.variantTotal > 1 ? `This is "${def.kind}" nugget #${def.variantIdx + 1} of ${def.variantTotal} for this listen — pick a DIFFERENT angle from the prior ${def.kind} nugget(s) above. No two ${def.kind} nuggets should overlap in subject, citation source, or framing. If the research only supports one strong ${def.kind} angle, return a nugget that pivots to an adjacent verifiable detail rather than padding the same story.\n` : ""}Focus: ${def.focus}
listenFor: ${def.listenFor}
${def.kind === "discovery" ? `HONESTY RULE: Only claim a connection you can verify from the research. Do NOT recommend artists sharing any part of ${artist}'s name.` : ""}
${def.includeArtistSummary ? `\nAlso generate "artistSummary": 2-3 punchy sentences about ${artist}.` : ""}

Return ONLY valid JSON:
{
  ${def.includeArtistSummary ? '"artistSummary": "...",' : ""}
  "nugget": {
    "headline": "Tease the story — make them need to read more",
    "text": "1-3 sentences building on the headline — each adds a new detail",
    "kind": "${def.kind}",
    "listenFor": ${def.listenFor},
    "imageSearchQuery": "the most visual specific thing this nugget names other than ${artist} — a person, building/place, ensemble, studio or instrument — written exactly as its Wikipedia article title (e.g. 'Tottenham House', 'Colin Greenwood', 'Spike Stent'); omit if the nugget is only about ${artist}",
    "imageCaption": "6-12 word caption",
    "mentionedArtists": ["every OTHER musician or band the headline or text names (collaborators, influences, recommendations), spelled exactly as written in the copy; [] if none. Never ${artist}."],
    "source": {
      "type": "youtube|article|interview",
      "title": "Source title",
      "publisher": "Real publisher name",
      "citIndex": <integer — the N of the single [CIT N] passage that states everything in this nugget>,
      "quoteSnippet": "Verbatim passage supporting the entire headline and body from the selected citation"
    }
  }
}`;

                const effectiveTemp = isSparseData ? Math.min(tierConfig.temperature, 0.75) : tierConfig.temperature;
                const callBody: any = {
                  contents: [{ role: "user", parts: [{ text: singlePrompt }] }],
                  generationConfig: { temperature: effectiveTemp },
                };
                // Search results can't be checked against a passage, so search
                // only when there are no passages to write from.
                if (!sourcePassages && (!exaPromptContext || isSparseData)) {
                  callBody.tools = [{ google_search: {} }];
                }

                let nuggetData: any = null;
                const WRITER_CALL_TIMEOUT_MS = 30_000;
                for (let attempt = 0; attempt < 3; attempt++) {
                  if (Date.now() >= citationOptions.deadline - 1000) break;
                  try {
                    // Per-attempt abort guard — a hanging Gemini response
                    // would otherwise hold the SSE connection open until
                    // the edge function's hard timeout fires.
                    const res = await geminiGenerate(MODELS.fast, callBody, { signal: AbortSignal.timeout(Math.max(1, Math.min(WRITER_CALL_TIMEOUT_MS, citationOptions.deadline - Date.now()))) });
                    if (!res.ok) {
                      if (res.status === 429 && attempt < 2) {
                        // Prefer server-provided Retry-After; otherwise exponential backoff (2s, 4s).
                        const retryAfterHeader = res.headers.get("retry-after");
                        const retryAfterSec = retryAfterHeader ? parseFloat(retryAfterHeader) : NaN;
                        const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
                          ? Math.min(retryAfterSec * 1000, 10_000)
                          : 2000 * Math.pow(2, attempt);
                        console.log(`[SSE] 429 for ${def.kind}, retrying in ${Math.round(delayMs)}ms (attempt ${attempt + 1}/3)`);
                        if (Date.now() + delayMs >= citationOptions.deadline - 1000) break;
                        await new Promise((resolve) => setTimeout(resolve, delayMs));
                        continue;
                      }
                      throw new Error(`Gemini returned ${res.status} for ${def.kind}`);
                    }
                    const data = await res.json();
                    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
                    if (!text.trim()) {
                      if (attempt < 2) {
                        await new Promise((resolve) => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
                        continue;
                      }
                      throw new Error(`Empty Gemini response for ${def.kind}`);
                    }
                    // Capture per-nugget grounding chunks so assembleNugget's
                    // source-resolution chain can verify URLs against real
                    // Google Search results (previously SSE-only gap).
                    const perNuggetChunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
                    if (perNuggetChunks.length > 0) {
                      groundingChunks.push(...perNuggetChunks);
                      console.log(`[SSE] ${def.kind}: ${perNuggetChunks.length} grounding chunks captured`);
                    }
                    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
                    const parsed = JSON.parse(cleaned);
                    nuggetData = parsed.nugget || (parsed.nuggets?.[0]);
                    if (parsed.artistSummary) sseArtistSummary = parsed.artistSummary;
                    break;
                  } catch (e) {
                    if (attempt >= 2) {
                      console.error(`[SSE] Failed to generate ${def.kind} nugget after 3 attempts:`, e);
                    }
                  }
                }
                _te(`writer_${def.kind}`);

                if (!nuggetData) {
                  console.warn(`[SSE] Skipping ${def.kind} — generation failed`);
                  continue;
                }

                // Force kind to match what we asked for. Each per-kind
                // prompt explicitly says `kind: "${def.kind}"` in the
                // JSON template, but Gemini occasionally drifts (returns
                // "track" when asked for "context", etc). Without this,
                // tier-scaled outputs (curious=6, nerd=9) would have no
                // safety net since the batch-path kind-fix block only
                // covers slots 0/1/2.
                if (nuggetData.kind !== def.kind) {
                  console.log(`[SSE KindFix] ${def.kind}#${def.variantIdx + 1}: "${nuggetData.kind}" → "${def.kind}"`);
                  nuggetData.kind = def.kind;
                }

                const headlineForHistory = nuggetData.headline || nuggetData.text;
                if (headlineForHistory) generatedHeadlines.push(headlineForHistory);

                // ── Image: named subject → cited article → Wikipedia → artist ──
                // Use baseIdx (kind anchor: artist=0, track=1, discovery=2)
                // so citation grouping stays aligned across tier-scaled
                // expansions where multiple nuggetDefs share a kind.
                await resolveStreamedNuggetImage(nuggetData, {
                  artist,
                  citationGroup: def.baseIdx,
                  exaCitationsStrict,
                  usedImageUrls,
                  artistImageUrl: safeSpotifyArtistImageUrl,
                  artistReference,
                });

                // ── Assemble + validate ──
                // streamedIndex matches the `index` field of the SSE event below,
                // keeping emitted IDs contiguous even when earlier defs were
                // skipped. (assembleNugget doesn't read the index today, but any
                // reader of the emitted nugget should see a coherent position.)
                let withheldReason = "";
                let [assembled] = await verifyFactSources([assembleNugget(nuggetData, streamedIndex)], {
                  ...citationOptions, perSentence: true, onWithheld: (_f, reason) => { withheldReason = reason; },
                });

                // ── One rewrite when the check rejects the wording ──
                // Most rejections are a real fact told with words the page
                // doesn't use. Give the writer the page and its own draft
                // once; the rewrite faces the same check.
                const citedIndex = toCitIndex(nuggetData.source?.citIndex);
                const citedPage = citedIndex != null ? exaCitations?.find((c) => c.citIndex === citedIndex && c.text) : undefined;
                // Copying a page's sentences is someone else's writing, often
                // with stale wording ("four years ago"); send it to the rewrite.
                const copiesSource = (n: any) => !!n && !!citedPage?.text &&
                  longestSharedRun(`${n.headline ?? ""} ${n.text ?? ""}`, citedPage.text) >= COPIED_RUN_WORDS;
                if (copiesSource(assembled)) {
                  console.log(`[SSE] ${def.kind} copies its source's wording — rewriting: "${(assembled.headline ?? "").slice(0, 60)}"`);
                  withheldReason = "copies the source wording";
                  assembled = undefined;
                }
                if (!assembled && citedPage && withheldReason !== "source page unavailable" && citationOptions.deadline - Date.now() > 20_000) {
                  try {
                    const rewritePrompt = `${CONSTITUTION_PREAMBLE}

This music story about ${artist} was rejected (${withheldReason}).

STORY:
${JSON.stringify({ headline: nuggetData.headline, text: nuggetData.text })}

SOURCE [CIT ${citedIndex}] "${citedPage.title}":
${citedPage.text!.slice(0, 6000)}

Rewrite the story so the headline and EVERY sentence of the text are each stated in this source about ${artist}; each sentence will be checked for its own quote. Keep the most interesting true detail and make it interesting through its specifics, not adjectives. Drop anything the source does not say, including listening suggestions and closing remarks about what it led to or meant. Add no dates, numbers, names, causes, motives or praise that the source does not state. Write in English, and don't copy the source's sentences or headline word for word. Replace relative times like "four years ago" with the year the source gives, or leave them out.

Return ONLY valid JSON: {"headline": "...", "text": "1-3 sentences", "quoteSnippet": "verbatim passage from the source supporting the whole story"}`;
                    const res = await geminiGenerate(MODELS.fast, {
                      contents: [{ role: "user", parts: [{ text: rewritePrompt }] }],
                      generationConfig: { temperature: 0.4, responseMimeType: "application/json" },
                    }, { signal: AbortSignal.timeout(Math.min(WRITER_CALL_TIMEOUT_MS, citationOptions.deadline - Date.now() - 5000)) });
                    if (res.ok) {
                      const data = await res.json();
                      const rewrite = JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}");
                      if (typeof rewrite.headline === "string" && typeof rewrite.text === "string") {
                        nuggetData = {
                          ...nuggetData, headline: rewrite.headline, text: rewrite.text,
                          source: { ...nuggetData.source, citIndex: citedIndex, quoteSnippet: rewrite.quoteSnippet ?? "" },
                        };
                        [assembled] = await verifyFactSources([assembleNugget(nuggetData, streamedIndex)], { ...citationOptions, perSentence: true });
                        if (copiesSource(assembled)) assembled = undefined;
                        console.log(`[SSE] Rewrite for ${def.kind} ${assembled ? "passed" : "still withheld"}`);
                      }
                    }
                  } catch (e) {
                    console.warn(`[SSE] Rewrite for ${def.kind} failed:`, e instanceof Error ? e.message : e);
                  }
                }
                if (!assembled) continue;

                // A story that retells a passage already told this listen is
                // a repeat in different words; drop it.
                const excerpt = assembled.source?.citation?.excerpt ?? "";
                if (retellsToldPassage(excerpt, toldExcerpts)) {
                  console.log(`[SSE] Skipping ${def.kind} — retells a passage already told: "${(assembled.headline ?? "").slice(0, 60)}"`);
                  continue;
                }
                if (excerpt) toldExcerpts.push(excerpt);

                // ── Recommendation passthrough ──
                // Discovery nuggets name an artist (and often a starting
                // track) in prose. Without these structured fields the
                // client has nothing to link, so the reader hits a
                // recommendation with no way to act on it. Resolving the
                // Spotify id here means the button deep-links instead of
                // falling back to a name search.
                //
                // Trust-but-verify: only carry a recommendation whose
                // name actually appears in the nugget's own copy. Gemini
                // occasionally fills the field with an artist it did not
                // mention, which would surface a button pointing
                // somewhere the text never sends the reader.
                const recName = nuggetData.recommendedArtist?.name?.trim();
                if (recName) {
                  const copy = `${assembled.headline ?? ""} ${assembled.text ?? ""}`.toLowerCase();
                  if (copy.includes(recName.toLowerCase())) {
                    assembled.recommendedArtist = {
                      name: recName,
                      spotifyArtistId: await resolveRecommendedArtistId(recName),
                    };
                    const recTrack = nuggetData.recommendedTrack;
                    if (recTrack?.title?.trim()) {
                      assembled.recommendedTrack = {
                        artist: recTrack.artist?.trim() || recName,
                        title: recTrack.title.trim(),
                      };
                    }
                  } else {
                    console.log(`[Recommend] Dropping "${recName}" — not named in the nugget copy`);
                  }
                }

                const sourceType = (assembled.source?.type || "").toLowerCase();
                const publisher = (assembled.source?.publisher || "").toLowerCase();
                if (
                  sourceType === "internal-data" || sourceType === "internal_data" ||
                  sourceType === "database" || sourceType === "editorial"
                ) {
                  console.log(`[SSE] Skipping hallucinated source type: ${def.kind}`);
                  continue;
                }
                if (HALLUCINATED_PUBLISHERS.some(hp => publisher.includes(hp))) {
                  console.log(`[SSE] Skipping hallucinated publisher: ${def.kind}`);
                  continue;
                }
                // Mirror the post-source filter (line ~3674) so SSE-path
                // nuggets get the same Google-search-URL rejection. A
                // search-engine URL on a citation is a fabricated specific
                // — drop the nugget rather than ship "View Source" that
                // dumps the user on Google.
                const sseSourceUrl = (assembled.source?.url || "").toLowerCase();
                const SEARCH_URL_PATTERNS_SSE = [
                  /\bgoogle\.[a-z.]+\/search\b/i,
                  /\bbing\.com\/search\b/i,
                  /\bduckduckgo\.com\b/i,
                  /\bsearch\.yahoo\.com\b/i,
                ];
                if (sseSourceUrl && SEARCH_URL_PATTERNS_SSE.some(p => p.test(sseSourceUrl))) {
                  console.log(`[SSE] Skipping unverified fabricated source for ${def.kind}: ${assembled.source?.url}`);
                  continue;
                }
                if (!sseSourceUrl && publisher && !isCatalogSource(sourceType, publisher)) {
                  console.log(`[SSE] Skipping nugget with claimed publisher but no URL and not a catalog platform for ${def.kind}: ${assembled.source?.publisher}`);
                  continue;
                }
                // Previous behavior dropped any sparse-artist nugget whose
                // source wasn't in KNOWN_REAL_PUBLISHERS (a small whitelist
                // of famous music publications). That whitelist is too
                // restrictive: legitimate smaller publications (Voyage MIA,
                // local magazines, niche blogs) fall through it even when
                // Gemini's grounding cites them correctly, producing
                // zero-nugget responses for real artists. We now rely on
                // HALLUCINATED_PUBLISHERS (explicit blocklist, checked just
                // above) + the schema-level source validation instead of
                // the whitelist filter. Log-only for observability.
                if (isSparseData && assembled.source?.verified === false) {
                  const pubNormalized = publisher.toLowerCase().replace(/^(the |www\.)/, "").replace(/\.(com|net|org|io|xyz)$/, "");
                  const isKnown = KNOWN_REAL_PUBLISHERS.has(pubNormalized) || KNOWN_REAL_PUBLISHERS.has(publisher.toLowerCase());
                  if (!isKnown) {
                    console.log(`[SSE] Allowing unverified source from non-whitelisted publisher "${assembled.source.publisher}" (sparse artist, not in HALLUCINATED_PUBLISHERS)`);
                  }
                }

                // ── Constitution score (soft, logged only) ──
                const sseValidation = validateNuggetQuality([nuggetData], artist);
                const cScore = sseValidation.constitutionScores?.[0] ?? 0;
                console.log(`[SSE] Constitution score for ${def.kind}: ${cScore}/${MAX_CONSTITUTION_SCORE}`);

                // ── Stream immediately ──
                streamedNuggets.push(assembled);
                const event = `data: ${JSON.stringify({
                  type: "nugget",
                  index: streamedIndex,
                  nugget: assembled,
                  totalExpected: targetCount,
                })}\n\n`;
                try { streamController.enqueue(encoder.encode(event)); } catch { /* stream closed */ }
                console.log(`[SSE] Streamed ${def.kind} nugget ${streamedIndex}: "${assembled.headline?.slice(0, 40)}"`);
                streamedIndex++;
              }

              // ── Done ──
              // Copy stream-local state back to the outer variables so the
              // post-IIFE path (cache writes, metrics) sees the same values
              // the SSE client received.
              artistSummary = sseArtistSummary;
              // trackSearchSkipped is set earlier, inside the Exa phase 2
              // strategy block (SEMI-STANDARD / ARTIST-HEAVY / SPARSE paths)
              // which runs before this IIFE. It tracks whether we skipped
              // the track-specific Exa search, not whether the Writer ran.
              noTrackData = !curatedFacts?.trackFacts?.length && trackSearchSkipped;
              rawNuggets = streamedNuggets;

              // If every Writer call failed, emit an explicit error event
              // instead of done(nuggets=[]) — saves the client from briefly
              // entering the "success but empty" path before noticing the
              // zero-nugget guard, which caused a visible flicker.
              if (streamedNuggets.length === 0) {
                const errorEvent = `data: ${JSON.stringify({ type: "error", message: "No nuggets generated — all Writer attempts failed" })}\n\n`;
                try {
                  streamController.enqueue(encoder.encode(errorEvent));
                  streamController.close();
                } catch { /* stream closed */ }
                console.warn("[SSE] All Writer calls failed — emitted error event");
                return;
              }

              const persisted = await persistStreamedNuggets(cacheAdminClient as unknown as Parameters<typeof persistStreamedNuggets>[0], {
                artist, title, uri: safeSpotifyTrackId ? `spotify:track:${safeSpotifyTrackId}` : safeAppleTrackId ? `apple:song:${safeAppleTrackId}` : "",
                tier, listenCount: safeListenCount, durationSec: cacheDurationSec,
                nuggets: streamedNuggets, externalLinks: buildExternalLinks(),
              });
              if (!persisted) console.warn("[SSE] Verified facts delivered but server cache persistence failed");
              const doneEvent = `data: ${JSON.stringify({ type: "done", artistSummary: sseArtistSummary, externalLinks: buildExternalLinks(), noTrackData })}\n\n`;
              try {
                streamController.enqueue(encoder.encode(doneEvent));
                streamController.close();
              } catch { /* stream closed */ }
              console.log("[SSE] All nuggets streamed, done");

              _timings.total = Date.now() - functionStartTime;
              console.timeEnd("[Timing] TOTAL");
              console.log(`[Timing] Breakdown:`, JSON.stringify(_timings));
            } catch (err) {
              console.error("[SSE] Stream error:", err);
              try { controller.error(err); } catch { /* already closed */ }
            }
          })();
        },
      });

      return new Response(stream, {
        headers: {
          ...corsHeaders,
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
        },
      });
    }

    // ── Non-SSE path: resolve all images in parallel, return JSON (backward compat) ──
    console.time("[Timing] Wiki image resolution"); _ts("wikiImages");
    // Same order as the streaming path: named subject → cited article →
    // Wikipedia → artist photo. Images the Writer already picked from the
    // visual candidates (_resolvedImageUrl) are kept as-is.
    await Promise.allSettled(rawNuggets.map((n, i) =>
      resolveStreamedNuggetImage(n, {
        artist,
        citationGroup: i,
        exaCitationsStrict,
        usedImageUrls,
        artistImageUrl: safeSpotifyArtistImageUrl,
        artistReference,
      })
    ));
    console.timeEnd("[Timing] Wiki image resolution"); _te("wikiImages");
    checkTimeout();
    rawNuggets.forEach((n, i) => {
      console.log(`[Image] nugget ${i}: ${n._resolvedImageUrl ? `${n._resolvedImageUrl} ("${n.imageSearchQuery ?? ""}")` : "none — frontend will use album art"}`);
    });

    // Step 4: Assemble response using shared helpers
    const nuggets = await verifyFactSources(rawNuggets.map((n, i) => assembleNugget(n, i)), citationOptions);
    const externalLinks = buildExternalLinks();

    // ── Fix 4: Post-generation source validation ──────────────────────
    // Filter out nuggets with hallucinated/invalid source types, publishers,
    // or URLs. This is the last line of defense — catches anything the
    // validator retry missed.
    const validatedNuggets = nuggets.filter((n: any) => {
      const sourceType = (n.source?.type || "").toLowerCase();
      const publisher = (n.source?.publisher || "").toLowerCase();
      const sourceUrl = (n.source?.url || "").toLowerCase();
      // Reject hallucinated source types
      if (sourceType === "internal-data" || sourceType === "internal_data" || sourceType === "database" || sourceType === "editorial") {
        console.log(`[SourceFilter] Removed nugget "${n.headline?.slice(0, 50)}" — hallucinated source type "${sourceType}"`);
        return false;
      }
      // Reject hallucinated publishers
      if (HALLUCINATED_PUBLISHERS.some(hp => publisher.includes(hp))) {
        console.log(`[SourceFilter] Removed nugget "${n.headline?.slice(0, 50)}" — hallucinated publisher "${n.source?.publisher}"`);
        return false;
      }
      // Reject search-engine URLs masquerading as article citations.
      // Pete: "I clicked View Source and it just took me to Google search."
      // Means the assembleNugget Google-fallback fired (no real article
      // URL was resolved from grounding), which signals the named
      // publication/quote in the body is unverified — almost always a
      // hallucinated specific. Better to ship 0 nuggets than a nugget
      // whose source the user can't verify.
      const SEARCH_URL_PATTERNS = [
        /\bgoogle\.[a-z.]+\/search\b/i,
        /\bbing\.com\/search\b/i,
        /\bduckduckgo\.com\b/i,
        /\bsearch\.yahoo\.com\b/i,
      ];
      if (sourceUrl && SEARCH_URL_PATTERNS.some(p => p.test(sourceUrl))) {
        console.log(`[SourceFilter] Removed nugget "${n.headline?.slice(0, 50)}" — search-engine URL "${n.source?.url}" indicates unverified fabricated source`);
        return false;
      }
      // Reject completely missing source URL when the nugget claims a
      // specific publisher. assembleNugget now leaves url empty (instead
      // of falling back to Google) when it can't resolve a real URL —
      // that's our signal that the publisher field is fabricated.
      if (!sourceUrl && publisher && !isCatalogSource(sourceType, publisher)) {
        console.log(`[SourceFilter] Removed nugget "${n.headline?.slice(0, 50)}" — claims publisher "${n.source?.publisher}" with no resolved article URL and not a catalog platform`);
        return false;
      }
      return true;
    });

    if (validatedNuggets.length < nuggets.length) {
      console.log(`[SourceFilter] Filtered ${nuggets.length - validatedNuggets.length} nuggets with hallucinated sources (${validatedNuggets.length} remaining)`);
    }

    _timings.total = Date.now() - functionStartTime;
    console.timeEnd("[Timing] TOTAL");
    console.log(`[Timing] Breakdown:`, JSON.stringify(_timings));

    // ── Server-side nugget_cache write ──────────────────────────────────
    // Historically the CLIENT wrote nugget_cache after receiving a response,
    // which fails for anon users (RLS requires authenticated or service_role).
    // That broke the stories pre-gen flow — pre-gen succeeded but nothing was
    // cached, so tapping a story re-triggered a full 15-25s generation.
    //
    // Fix: the server writes here using the admin key (bypasses RLS). The
    // client's cache-read path is unchanged. Client's cache-write is now
    // redundant but harmless.
    // Compute cache-key components once — used by both the success
    // path (writes validatedNuggets) and the synthetic fallback below
    // (writes ONE catalog-grounded nugget when the validator stripped
    // everything). Pete's invariant: a pre-gen call must always result
    // in a cache row so the pink ring → tap → instant nugget flow
    // never breaks for sparse artists.
    const fallbackUri = rawSpotifyTrackId ? `spotify:track:${rawSpotifyTrackId}`
      : rawAppleTrackId ? `apple:song:${rawAppleTrackId}`
      : "";
    const fallbackTrackId = `real::${artist}::${title}::::${fallbackUri}`;
    const fallbackTier = (rawTier === "curious" || rawTier === "nerd") ? rawTier : "casual";
    const fallbackDbCacheKey = nuggetCacheKey({ artist, title, tier: fallbackTier });

    if (validatedNuggets.length > 0) {
      try {
        const uri = fallbackUri;
        const trackId = fallbackTrackId;
        const tier = fallbackTier;
        const dbCacheKey = fallbackDbCacheKey;

        // Build full Nugget[] matching the shape client's cache-read expects.
        // Timestamps MUST mirror src/hooks/useAINuggets.ts `makeTimestamp`:
        //   - First nugget pinned at earlyStart=0 so a tap-on-pink-ring
        //     story shows nugget #0 the moment the song starts (Pete's
        //     model: "click pink circle → song plays AND first nugget
        //     takes over screen"). Drift between this and the client
        //     formula was the source of the "tapped, no nugget for 70+
        //     seconds" bug — the background full pre-gen overwrote the
        //     partial (timestamp=0) row with timestamps starting at ~71s.
        //   - Subsequent nuggets distribute evenly to durationSec - endBuffer.
        const earlyStart = 0;
        const endBuffer = 15;
        const usable = Math.max(cacheDurationSec - earlyStart - endBuffer, 30);
        const denom = Math.max(validatedNuggets.length - 1, 1);
        const spacing = usable / denom;
        const cacheNuggets = validatedNuggets.map((n: any, i: number) => {
          const sourceId = `ai-src-${trackId}-L${safeListenCount}-${i}`;
          const nuggetId = `ai-nug-${trackId}-L${safeListenCount}-${i}`;
          const ts = Math.min(Math.floor(earlyStart + spacing * i), cacheDurationSec - 10);
          return {
            id: nuggetId, trackId, timestampSec: ts, durationMs: 7000,
            headline: n.headline || n.text?.slice(0, 80) || "Music Fact",
            text: n.text, kind: n.kind, listenFor: n.listenFor || false,
            sourceId, imageUrl: n.imageUrl, imageCaption: n.imageCaption,
          };
        });
        const cacheSources: Record<string, unknown> = {};
        validatedNuggets.forEach((n: any, i: number) => {
          const sourceId = `ai-src-${trackId}-L${safeListenCount}-${i}`;
          cacheSources[sourceId] = { id: sourceId, ...n.source };
        });
        cacheSources.artistSummary = artistSummary;
        cacheSources.externalLinks = externalLinks;

        if (!cacheAdminClient) {
          console.warn("[NuggetCache] server upsert skipped — no admin key configured");
        } else {
          // A wave call (listen 2+) generates only that wave's angles, so
          // the response is a DELTA, not the whole set. Overwriting the
          // row with it drops everything earlier waves produced, and a
          // later first-time listener gets whichever wave happened to run
          // last instead of the track's full depth.
          //
          // The client used to repair this by writing the accumulated set
          // itself. nugget_cache RLS now forbids client writes to a ready
          // row, so the merge belongs here, where the admin key is.
          let mergedNuggets = cacheNuggets;
          let mergedSources = cacheSources;
          let priorReadFailed = false;
          if (safeListenCount > 1) {
            const { data: prior, error: priorErr } = await cacheAdminClient
              .from("nugget_cache")
              .select("nuggets, sources")
              .eq("track_id", dbCacheKey)
              .maybeSingle();
            // A failed read is NOT the same as "no prior row". Treating it
            // as one would merge against nothing and write this wave's
            // delta over whatever is there — silently reinstating the
            // exact overwrite this merge exists to prevent, with nothing
            // in the logs to show for it.
            //
            // So: say so loudly, and skip the write entirely. The row we
            // cannot read may hold every earlier wave; leaving it intact
            // costs this wave's contribution to the cache, while
            // overwriting could destroy all of them. The listener in
            // front of us is unaffected either way — they already have
            // these nuggets in memory — and the next listen retries.
            if (priorErr) {
              priorReadFailed = true;
              console.warn(
                `[NuggetCache] prior-row read failed for ${dbCacheKey.slice(0, 80)} ` +
                `(listen ${safeListenCount}) — skipping the write rather than ` +
                `overwriting an unread row:`, priorErr.message,
              );
            }
            const priorNuggets: any[] = Array.isArray(prior?.nuggets) ? prior.nuggets.filter((n: any) => hasFactEvidence(n, prior.sources?.[n.sourceId] ?? n.source)) : [];
            if (priorNuggets.length > 0) {
              // Drop prior entries this wave supersedes. By id for rows
              // written after wave ids became listen-scoped, and by
              // headline for older rows where every wave was written as
              // "L1" — without that, those legacy rows would merge into
              // visible duplicates.
              const ids = new Set(cacheNuggets.map((n: any) => n.id));
              const heads = new Set(
                cacheNuggets.map((n: any) => String(n.headline ?? "").trim().toLowerCase()),
              );
              mergedNuggets = [
                ...priorNuggets.filter((n: any) =>
                  !ids.has(n?.id) && !heads.has(String(n?.headline ?? "").trim().toLowerCase())),
                ...cacheNuggets,
              ];
              const priorSources = prior?.sources && typeof prior.sources === "object"
                ? prior.sources as Record<string, unknown>
                : {};
              mergedSources = { ...priorSources, ...cacheSources };
            }
          }

          // priorReadFailed means we already warned and are deliberately
          // writing nothing — see the read above.
          if (!priorReadFailed) {
            const { error: cacheErr } = await cacheAdminClient.from("nugget_cache").upsert(
              { track_id: dbCacheKey, nuggets: mergedNuggets, sources: mergedSources, status: "ready" },
              { onConflict: "track_id" },
            );
            if (cacheErr) {
              console.warn(`[NuggetCache] server upsert failed (non-fatal):`, cacheErr.message);
            } else {
              console.log(`[NuggetCache] server upserted ${mergedNuggets.length} nuggets (listen ${safeListenCount}, +${cacheNuggets.length} this wave) for ${dbCacheKey.slice(0, 80)}`);
            }
          }
        }
      } catch (e) {
        console.warn("[NuggetCache] server upsert threw (non-fatal):", e);
      }
    }

    return new Response(JSON.stringify({ nuggets: validatedNuggets, artistSummary, externalLinks, noTrackData }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.timeEnd("[Timing] TOTAL");
    console.error("generate-nuggets error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
