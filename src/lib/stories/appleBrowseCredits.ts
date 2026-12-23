import { z } from "zod";
import { storiesApi } from "./environment";
import { sameLabel, type ArtistCredit } from "./reader";
import { recordingArtists } from "./recordingArtists";
import { appleArtists } from "./stagingCatalog";
import { untilSwitched } from "./untilSwitched";

const catalogId = z.string().regex(/^[1-9]\d{0,19}$/);
const artist = z.object({
  type: z.literal("artists"), id: catalogId, attributes: z.object({ name: z.string() }),
  views: z.object({ "top-songs": z.object({ data: z.array(z.unknown()) }) }),
});
const song = z.object({
  type: z.literal("songs"), id: catalogId,
  attributes: z.object({ artistName: z.string(), isrc: z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/) }),
  relationships: z.object({ artists: z.object({
    data: z.tuple([z.object({ id: catalogId, type: z.literal("artists") })]),
  }) }),
});

type Pick = { name: string; id: string };

/** One small public catalog read per visible group. An artist in heavy
 * rotation may have no track at all in the listener's recent songs. */
async function topSongs(picks: Pick[], storefront: string, signal: AbortSignal) {
  const codes = new Map<string, string>();
  if (!picks.length || !/^[a-z]{2}$/.test(storefront) || signal.aborted) return codes;
  const key = await (await import("@/hooks/useAppleMusicToken")).fetchAppleDeveloperToken();
  if (!key || signal.aborted) return codes;
  const params = new URLSearchParams({
    ids: picks.map(p => p.id).join(","), views: "top-songs", "include[songs]": "artists",
  });
  const response = await fetch("https://api.music.apple.com/v1/catalog/" + storefront + "/artists?" + params, {
    headers: { Authorization: "Bearer " + key }, signal, credentials: "omit",
    referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
  });
  if (!response.ok) return codes;
  const data = z.object({ data: z.array(z.unknown()) }).parse(await response.json()).data;
  const rows = data.flatMap(item => {
    const parsed = artist.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  for (const pick of picks) {
    const matches = rows.filter(row => row.id === pick.id);
    if (matches.length !== 1 || !sameLabel(matches[0].attributes.name, pick.name)) continue;
    for (const entry of matches[0].views["top-songs"].data) {
      const record = song.safeParse(entry).data;
      if (record && record.relationships.artists.data[0].id === pick.id && sameLabel(record.attributes.artistName, pick.name)) {
        codes.set(pick.id, record.attributes.isrc);
        break;
      }
    }
  }
  return codes;
}

/** Lazy and read-only. No song ID is sent to the recording service, so
 * a Browse read cannot save a new Apple link. Never request research. */
export function appleBrowseCredits(artists: Pick[], storefront: string, parent: AbortSignal) {
  const api = storiesApi();
  const picks = artists.filter(p => catalogId.safeParse(p.id).success && !appleArtists.has(p.id)).slice(0, 3);
  let reading: Promise<Map<string, string>> | undefined;
  return async (name: string, id: string, signal: AbortSignal): Promise<ArtistCredit | undefined> => {
    if (parent.aborted || signal.aborted || !picks.some(p => p.id === id && p.name === name)) return;
    // All rows share the rail's controller. The first reader's deadline
    // also bounds the single catalog request.
    reading ??= untilSwitched(api, signal, child => topSongs(picks, storefront, child));
    const isrc = (await reading).get(id);
    if (!isrc || signal.aborted || parent.aborted || storiesApi() !== api) return;
    const credit = await recordingArtists(isrc, { artists: [id], storefront }, signal);
    if (credit && !credit.others?.length && sameLabel(credit.name, name) && !signal.aborted &&
      !parent.aborted && storiesApi() === api) return credit;
  };
}
