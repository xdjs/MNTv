import { storiesApi } from "./environment";
import { playbackRequest } from "./playback";
import { sameLabel, type ArtistCredit } from "./reader";
import { untilSwitched } from "./untilSwitched";

export type ArtistSong = { uri?: string; title: string; artist: string };
type Check = { controller: AbortController; readers: number; result: Promise<ArtistCredit | undefined> };
const pending = new Map<string, Check>();

/** An Apple page can use one of the artist's own recordings. Verify
 * the page's Apple ID as well as the song and credited name. The links
 * and stories panels share only an in-flight check for the same API. */
export async function applePageCredit(name: string, id: string, songs: ArtistSong[], signal: AbortSignal) {
  if (signal.aborted || !/^[1-9]\d{0,19}$/.test(id)) return;
  const own = songs.filter(song => song.uri?.startsWith("apple:song:") && sameLabel(song.artist, name))
    .slice(0, 3).map(({ uri, title, artist }) => ({ uri: uri!, title, artist, artistId: id }));
  if (!own.length) return;
  const api = storiesApi();
  const key = JSON.stringify([api.environment, name, own]);
  let check = pending.get(key);
  if (!check) {
    const controller = new AbortController();
    const result = untilSwitched(api, controller.signal, async child => {
      for (const song of own) {
        const request = await playbackRequest(song, child, async () => null).catch(() => undefined);
        if (child.aborted) return;
        if (request && !request.others?.length && sameLabel(request.credit.name, name)) return request.credit;
      }
    }).catch(() => undefined);
    check = { controller, result, readers: 0 };
    pending.set(key, check);
  }
  check.readers++;
  const release = () => {
    if (--check.readers === 0) {
      pending.delete(key);
      check.controller.abort();
    }
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    const credit = await check.result;
    if (!signal.aborted && api === storiesApi()) return credit;
  } finally {
    signal.removeEventListener("abort", release);
    if (!signal.aborted) release();
  }
}
