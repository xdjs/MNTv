import { splitAppleCredit } from "../../../supabase/functions/_shared/creditedArtists";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { followEmptyFeed } from "./followEmptyFeed";
import { playbackRequest } from "./playback";
import { readStories, type PublishedStory } from "./reader";
import { requestArtistCoverage } from "./requestArtistCoverage";
import type { HomeArtist, HomeProgress, HomeRelease, HomeSong } from "./homeStories";

const MAX_ARTISTS = 6;
const MAX_STORIES = 6;
const RELEASE_DAYS = 90;
/** First stories are researched for this many of the listener's artists each time the app starts. */
const RESEARCH_PER_LAUNCH = 3;
const asked = new Set<string>();

type Resource = {
  id?: string;
  attributes?: {
    name?: string; artistName?: string; albumName?: string; releaseDate?: string; isSingle?: boolean; url?: string;
    artwork?: { url?: string };
  };
  relationships?: { artists?: { data?: { id?: string }[] } };
  views?: Record<string, { data?: Resource[] } | undefined>;
};

const same = (a: string, b: string) => a.normalize("NFC").trim().toLowerCase() === b.normalize("NFC").trim().toLowerCase();
const art = (r: Resource | undefined, size: number) =>
  r?.attributes?.artwork?.url?.replace("{w}", String(size)).replace("{h}", String(size)).replace("{f}", "jpg");

/** The release card the web home shows, from catalog data alone. No model writes it. */
export function appleRelease(artist: string, album: Resource, now = Date.now()): HomeRelease | undefined {
  const { name, releaseDate, artistName, isSingle, url } = album.attributes ?? {};
  const days = Math.floor((now - new Date(releaseDate ?? "").getTime()) / 86400_000);
  if (!album.id || !name || !Number.isFinite(days) || days < 0 || days > RELEASE_DAYS) return;
  const title = name.replace(/\s+-\s+(Single|EP)$/u, "");
  const others = splitAppleCredit(artistName, artist).filter(other => other !== artist);
  const when = days <= 7 ? "this week" : days <= 30 ? "this month" : days <= 60 ? "last month"
    : `${Math.round(days / 30)} months ago`;
  return {
    kind: others.length ? "collab" : "new-release",
    headline: others.length
      ? `${artist} teamed up with ${others.slice(0, 2).join(" and ")} on "${title}"`
      : `${artist} released ${isSingle ? "a new single" : "a new album"}: "${title}"`,
    text: `Dropped ${when}. Tap in to hear what ${others.length ? "they just made together" : "they've been working on"}.`,
    imageUrl: art(album, 800),
    song: { title, subtitle: artistName ?? artist, uri: "apple:album:" + album.id, image: art(album, 300) },
    url: url?.startsWith("https://music.apple.com/") ? url : undefined,
  };
}

/**
 * "Your artists, lately" for Apple Music: the artists behind the listener's
 * own albums and songs, each with a recent release from the catalog and the
 * stories Music Nerd has already saved. With `research`, the first few
 * artists who have no stories get theirs written, as a first play would:
 * at most three artists each time the app starts, and never one twice.
 */
export async function appleLately(songs: HomeSong[], signal: AbortSignal,
  onProgress?: (progress: HomeProgress) => void, research = false): Promise<HomeArtist[]> {
  const store = readAppleStorefront();
  const token = await (await import("@/hooks/useAppleMusicToken")).fetchAppleDeveloperToken();
  if (!token || signal.aborted || !/^[a-z]{2}$/.test(store)) return [];
  const get = async (path: string): Promise<Resource[]> => {
    const res = await fetch("https://api.music.apple.com/v1/catalog/" + store + path, {
      headers: { Authorization: "Bearer " + token }, signal, redirect: "error", credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    return res.ok ? ((await res.json()) as { data?: Resource[] }).data ?? [] : [];
  };

  // Whose albums and songs these are, in the music app's order.
  const ids = (kind: "album" | "song") => [...new Set(songs.flatMap(song =>
    new RegExp(`^apple:${kind}:([1-9]\\d{0,19})$`).exec(song.uri)?.[1] ?? []))].slice(0, 20);
  const [albums, tracks] = await Promise.all((["album", "song"] as const).map(kind => {
    const list = ids(kind);
    return list.length ? get(`/${kind}s?ids=${list.join(",")}&include=artists`).catch(() => []) : [];
  }));
  const owner = new Map<string, string>();
  for (const [kind, list] of [["album", albums], ["song", tracks]] as const) {
    for (const r of list) {
      const artist = r.relationships?.artists?.data?.[0]?.id;
      if (r.id && artist && /^[1-9]\d{0,19}$/.test(artist)) owner.set(`apple:${kind}:${r.id}`, artist);
    }
  }
  const artistIds = [...new Set(songs.flatMap(song => owner.get(song.uri) ?? []))].slice(0, MAX_ARTISTS);
  if (signal.aborted || !artistIds.length) return [];

  const found: (HomeArtist | undefined)[] = [];
  let done = 0;
  let researching = 0;
  const report = () => onProgress?.({
    artists: found.filter((artist): artist is HomeArtist => !!artist), done, total: artistIds.length, researching,
  });
  const shown = (stories: PublishedStory[]) => stories.filter(story => story.imageUrl).slice(0, MAX_STORIES);
  const following: Promise<void>[] = [];
  report();
  await Promise.all(artistIds.map(async (id, index) => {
    try {
      const [artist] = await get(`/artists/${id}?views=latest-release,top-songs`);
      const name = artist?.attributes?.name;
      if (!name || signal.aborted) return;
      const latest = [...(artist.views?.["latest-release"]?.data ?? [])]
        .sort((a, b) => (b.attributes?.releaseDate ?? "").localeCompare(a.attributes?.releaseDate ?? ""))[0];
      const release = latest && appleRelease(name, latest);
      // Their own songs first: a collab's stories belong to whoever it is credited to first.
      const tops = (artist.views?.["top-songs"]?.data ?? []).filter(r => r.id && r.attributes?.name)
        .map((r): HomeSong => ({
          title: r.attributes!.name!, subtitle: r.attributes!.artistName ?? name,
          uri: "apple:song:" + r.id, image: art(r, 300),
        }));
      const ordered = [...tops.filter(t => same(t.subtitle, name)), ...tops.filter(t => !same(t.subtitle, name))];
      let song = ordered[0];
      let request: Awaited<ReturnType<typeof playbackRequest>>;
      for (const candidate of ordered.slice(0, 3)) {
        const found = await playbackRequest({ uri: candidate.uri, artist: candidate.subtitle, title: candidate.title },
          signal, async () => null).catch(() => undefined);
        if (signal.aborted) return;
        // Never another artist's feed under this artist's name.
        if (found && same(found.credit.name, name)) {
          request = found;
          song = candidate;
          break;
        }
      }
      let stories: PublishedStory[] = [];
      const play = song ?? release?.song;
      const show = () => {
        if (play && (release || stories.length)) {
          found[index] = { name, image: art(artist, 200) ?? play.image, song: play, release, stories };
        }
      };
      if (song && request) {
        // The artist's feed, never a track: a track read could report a gap to research.
        if (!signal.aborted) {
          stories = shown((await readStories({ credit: request.credit }, signal).catch(() => undefined))?.stories ?? []);
        }
        // No stories yet: ask as a first play of this song would, or join a job already writing them.
        if (research && !stories.length && !signal.aborted) {
          const feed = await readStories({ credit: request.credit, track: song.title }, signal).catch(() => undefined);
          const gap = feed?.gap;
          const mayAsk = !!gap && !feed.generating && !asked.has(gap.artistId) && asked.size < RESEARCH_PER_LAUNCH;
          if (feed && gap && (feed.generating || mayAsk)) {
            // Counted before the request leaves, so artists checked together cannot exceed the limit.
            if (mayAsk) asked.add(gap.artistId);
            researching += 1;
            following.push(followEmptyFeed(feed, signal, next => {
              const arrived = shown(next?.stories ?? []);
              if (!arrived.length || signal.aborted) return;
              stories = arrived;
              show();
              report();
            }, new Set(), mayAsk ? requestArtistCoverage : undefined).finally(() => {
              researching -= 1;
              if (!signal.aborted) report();
            }));
          }
        }
      }
      show();
    } catch { /* one artist's failure never empties the rail */ } finally {
      done += 1;
      if (!signal.aborted) report();
    }
  }));
  await Promise.all(following);
  return found.filter((artist): artist is HomeArtist => !!artist);
}

/** For tests: forget which artists this launch has asked about. */
export function forgetAsked() { asked.clear(); }
