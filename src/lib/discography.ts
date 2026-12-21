// Pure helpers behind the artist page's Discography section: what kind of
// release something is, which group it is listed in, newest-first order and
// the title search. No fetching and no React here.

/** One release as the `spotify-artist` edge function returns it, plus where a tap goes. */
export interface Release {
  id: string;
  title: string;
  imageUrl: string;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; empty when the catalog has no date. */
  releaseDate: string;
  /** Spotify `album_type` (album / single / compilation); Apple: single when `isSingle`, else album. */
  albumType: string;
  totalTracks: number;
  href: string;
}

export type ReleaseKind = "album" | "ep" | "single" | "compilation";
export type ReleaseGroupId = "albums" | "singles" | "compilations";
export interface ReleaseGroup {
  id: ReleaseGroupId;
  label: string;
  releases: Release[];
}

// Apple Music appends these to an album's name; Spotify never does.
const APPLE_SUFFIX = /\s+-\s+(Single|EP)$/u;

const KIND_LABEL: Record<ReleaseKind, string> = {
  album: "Album", ep: "EP", single: "Single", compilation: "Compilation",
};
const GROUPS: { id: ReleaseGroupId; label: string; kinds: ReleaseKind[] }[] = [
  { id: "albums", label: "Albums", kinds: ["album"] },
  { id: "singles", label: "Singles & EPs", kinds: ["single", "ep"] },
  { id: "compilations", label: "Compilations", kinds: ["compilation"] },
];

/**
 * Only from fields the catalogs really send. Apple names the kind in the
 * title suffix. Spotify has no EP type: an EP arrives as a `single` with
 * several tracks, and Spotify's own rule is that a single has up to three.
 */
export function releaseKind(release: Pick<Release, "title" | "albumType" | "totalTracks">): ReleaseKind {
  const suffix = APPLE_SUFFIX.exec(release.title)?.[1];
  if (suffix === "EP") return "ep";
  if (suffix === "Single") return "single";
  const type = release.albumType.toLowerCase();
  if (type === "compilation") return "compilation";
  if (type === "ep") return "ep";
  if (type === "single") return release.totalTracks >= 4 ? "ep" : "single";
  return "album";
}

export function releaseKindLabel(release: Pick<Release, "title" | "albumType" | "totalTracks">) {
  return KIND_LABEL[releaseKind(release)];
}

/** The title without Apple's " - Single" / " - EP"; the kind is shown next to it instead. */
export function releaseTitle(title: string) {
  return title.replace(APPLE_SUFFIX, "");
}

export function releaseYear(releaseDate: string) {
  return /^\d{4}/.exec(releaseDate)?.[0] ?? "";
}

/** Newest first. Undated releases go last; ties keep the catalog's order. */
export function newestFirst(releases: Release[]): Release[] {
  return releases
    .map((release, index) => ({ release, index }))
    .sort((a, b) => {
      const [x, y] = [a.release.releaseDate, b.release.releaseDate];
      if (x !== y) {
        if (!x) return 1;
        if (!y) return -1;
        return x < y ? 1 : -1;
      }
      return a.index - b.index;
    })
    .map(row => row.release);
}

/** Albums, then Singles & EPs, then Compilations. A group with nothing in it is left out. */
export function groupReleases(releases: Release[]): ReleaseGroup[] {
  const sorted = newestFirst(releases);
  return GROUPS
    .map(({ id, label, kinds }) => ({ id, label, releases: sorted.filter(r => kinds.includes(releaseKind(r))) }))
    .filter(group => group.releases.length > 0);
}

/** The most recent dated release, if any release has a date. */
export function latestRelease(releases: Release[]): Release | undefined {
  return newestFirst(releases).find(release => !!release.releaseDate);
}

/** Lower case, no accents, single spaces: "Beyoncé" is found by "beyonce". */
export function searchKey(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Releases whose title contains the query. An empty query keeps everything. */
export function filterReleases(releases: Release[], query: string): Release[] {
  const key = searchKey(query);
  if (!key) return releases;
  return releases.filter(release => searchKey(releaseTitle(release.title)).includes(key));
}
