// Guards for the generic images a nugget falls back to when the Writer
// didn't name a subject to picture. Pure apart from injected fetch/vision
// calls, so generate-nuggets and the tests share one implementation.
//
// Seen on Pete Rango – "KILL EM" (2026-12-08): one nugget showed a cited
// article's photo of Cherele captioned "Pete Rango", one linked an image
// that 404s, and two showed the same Apple artist photo at different sizes.

export type ImageData = { mimeType: string; base64: string };

/**
 * One key per photo, whatever rendition or size the URL asks for, so the
 * same picture isn't shown twice under two URLs.
 */
export function imageIdentityKey(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return trimmed.toLowerCase();
  }
  const host = url.hostname.toLowerCase();
  let path = decodeURIComponent(url.pathname);

  // Apple: /image/thumb/<asset>/<WxH><crop>.<ext> — the last segment is the rendition.
  if (host.endsWith("mzstatic.com") && path.startsWith("/image/thumb/")) {
    return `mzstatic:${path.replace(/^\/image\/thumb\//, "").replace(/\/[^/]+$/, "")}`;
  }
  // Wikimedia: /wikipedia/<wiki>/thumb/a/ab/File.jpg/500px-File.jpg → File.jpg
  if (host.endsWith("wikimedia.org") || host.endsWith("wikipedia.org")) {
    const thumb = path.match(/\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/([^/]+)\//i);
    const file = thumb?.[1] ?? path.split("/").pop() ?? path;
    return `wikimedia:${file.toLowerCase()}`;
  }
  // WordPress and most CMSs: photo-1000x600.jpg is a resize of photo.jpg.
  path = path.replace(/-\d{2,5}x\d{2,5}(\.[a-z0-9]+)$/i, "$1");
  return `${host.replace(/^www\./, "")}${path}`.toLowerCase();
}

/** A Set of image URLs that compares photos, not URL strings. */
export class ImageKeySet extends Set<string> {
  constructor(urls: Iterable<string> = []) {
    super();
    for (const url of urls) this.add(url);
  }
  override add(url: string): this {
    return super.add(imageIdentityKey(url));
  }
  override has(url: string): boolean {
    return super.has(imageIdentityKey(url));
  }
}

/**
 * The artist photo is the last resort. An "artist" nugget may repeat it;
 * any other nugget gets it only while it isn't already on screen, so the
 * client shows the track's cover instead of the same face again.
 */
export function mayReuseArtistPhoto(kind: string | undefined, artistPhotoUrl: string, used: Set<string>): boolean {
  return kind === "artist" || !used.has(artistPhotoUrl);
}

/** How many article images to try before giving up — each costs a fetch and a vision call. */
const MAX_CHECKED = 3;

/**
 * First article image that loads and shows the artist.
 *
 * These images are captioned with the artist's name, so they must be of
 * the artist: an article that mentions the artist often leads with someone
 * else. Without a reference photo nothing can be verified, so nothing is
 * used. A failed check counts as "no".
 */
export async function pickVerifiedArticleImage(
  urls: readonly string[],
  used: Set<string>,
  deps: {
    fetchImage: (url: string) => Promise<ImageData | null>;
    samePerson: (reference: ImageData, candidate: ImageData) => Promise<boolean>;
    reference: ImageData | null;
  },
): Promise<string | null> {
  if (!deps.reference) return null;
  const seen = new ImageKeySet();
  let checked = 0;
  for (const url of urls) {
    if (checked >= MAX_CHECKED) break;
    if (used.has(url) || seen.has(url)) continue;
    seen.add(url);
    checked++;
    const candidate = await deps.fetchImage(url).catch(() => null);
    if (!candidate) continue;
    const same = await deps.samePerson(deps.reference, candidate).catch(() => false);
    if (same) return url;
  }
  return null;
}
