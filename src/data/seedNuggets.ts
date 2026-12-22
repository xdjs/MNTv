import { DEMO_TRACKS, type DemoTrackMeta } from "./demoRecording";
import { hasFactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
import type { FactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
/**
 * Seed data for demo tracks — pre-curated nuggets served instantly
 * without hitting the AI generation pipeline.
 *
 * JSON files are loaded on demand via dynamic import() so they don't
 * bloat the main bundle (~524 KB of seed data stays out of the index chunk).
 */

// ── Types ───────────────────────────────────────────────────────────────────

interface SeedNuggetData {
  headline: string;
  text: string;
  kind: "artist" | "track" | "discovery" | "context";
  listenFor?: boolean;
  imageUrl?: string;
  imageCaption?: string;
  source: {
    citation?: FactEvidence;
    type: "youtube" | "article" | "interview";
    title: string;
    publisher: string;
    url?: string;
    embedId?: string;
    quoteSnippet?: string;
    locator?: string;
  };
  /** Artists named in the copy, linked to their artist pages. */
  mentionedArtists?: string[];
}

interface SeedListenFile {
  nuggets: SeedNuggetData[];
}

interface SeedCompanionNugget {
  citation?: FactEvidence;
  id: string;
  text: string;
  category: string;
  headline: string;
  imageUrl?: string | null;
  sourceUrl?: string;
  timestamp: number;
  sourceName?: string;
  imageCaption?: string | null;
  listenUnlockLevel: number;
}

interface SeedCompanionFile {
  nuggets: SeedCompanionNugget[];
  trackStory: string;
  artistSummary: string;
  externalLinks: { url: string; label: string }[];
}

// ── Demo track registry ─────────────────────────────────────────────────────

type Tier = "casual" | "curious" | "nerd";

/** Look up a demo track by its simple ID (e.g. "demo-weird-fishes"). */
export function getDemoTrackById(id: string): DemoTrackMeta | null {
  return DEMO_TRACKS.find((t) => t.id === id) || null;
}

/** Maps "Artist::Title" → the file-name slug used in src/data/seed/ */
const SEED_TRACKS: Record<string, string> = {
  ...Object.fromEntries(DEMO_TRACKS.map(t => [`${t.artist}::${t.title}`, t.slug])),
  // Earlier demo links and saved references used the unspaced title.
  "Radiohead::Weird Fishes/Arpeggi": "radiohead",
};

// ── Dynamic import helpers ──────────────────────────────────────────────────

// Vite requires the import path to start with a known prefix so it can
// discover which files to split into on-demand chunks. The glob pattern
// below covers all JSON files under ./seed/.
const seedModules = import.meta.glob<SeedListenFile | SeedCompanionFile>(
  "./seed/*.json"
);

async function loadSeedJson<T>(fileName: string): Promise<T | null> {
  const key = `./seed/${fileName}`;
  const loader = seedModules[key];
  if (!loader) return null;
  const mod = await loader();
  // Vite may wrap the default export in { default: ... } for JSON
  return ("default" in mod ? mod.default : mod) as T;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Check if a track is a seeded demo track. (Synchronous — no data loaded.)
 */
export function isSeedTrack(artist: string, title: string): boolean {
  return `${artist}::${title}` in SEED_TRACKS;
}

/**
 * Returns seed listen nuggets for a demo track, or `null` for non-demo tracks.
 * Listen count is clamped to 1–3 (4+ reuses listen3 data).
 */
/** Other artists the demo nuggets name: collaborators, label mates and
 *  recommendations. Hand-curated, because these seeds predate the
 *  server-side mentionedArtists field that live nuggets carry. */
const SEED_MENTIONED_ARTISTS: Record<string, string[]> = {
  billie: ["Finneas", "Lil Nas X", "Billy Ray Cyrus", "AURORA", "Melanie Martinez", "Olivia Rodrigo", "Ariana Grande"],
  daftpunk: ["Nile Rodgers", "Chic", "Alan Braxe", "Fred Falke", "Stardust", "Modjo", "Justice", "Neil Landstrumm", "The Beach Boys", "Beach Boys"],
  jameecornelia: ["Namir Blade", "Pink Siifu", "Nappy Nina", "Yani Mo", "Fatboi Sharif", "H31R"],
  kendrick: ["ScHoolboy Q", "Mike WiLL Made-It", "Kanye West", "Anna Wise", "JID", "Isaiah Rashad", "Tyler, The Creator", "Black Hippy"],
  peterango: ["Anderson .Paak", "Anderson Paak", "FKJ", "Kilo Kish", "Foushee", "KAYTRANADA", "Louis Futon", "Samiyam", "ASAP Ferg", "A$AP Ferg", "Dom Kennedy", "SG Lewis", "Hudson Mohawke"],
  radiohead: ["Thom Yorke", "Jonny Greenwood", "Steve Reich", "Talk Talk", "DJ Shadow", "Jeff Buckley", "Nirvana", "Mark Hollis", "Nigel Godrich", "Ultraísta", "Genesis", "Queen"],
};

function withMentions(slug: string, nuggets: SeedNuggetData[]): SeedNuggetData[] {
  const names = SEED_MENTIONED_ARTISTS[slug] ?? [];
  return nuggets.map((n) => {
    const copy = `${n.headline} ${n.text}`.toLowerCase();
    const found = names.filter((name) => copy.includes(name.toLowerCase()));
    return found.length ? { ...n, mentionedArtists: found } : n;
  });
}

export async function getSeedListenNuggets(
  artist: string,
  title: string,
  tier: Tier,
  listenCount: number
): Promise<SeedNuggetData[] | null> {
  const slug = SEED_TRACKS[`${artist}::${title}`];
  if (!slug) return null;

  const idx = Math.min(Math.max(listenCount, 1), 3); // 1, 2, or 3
  const fileName = `${slug}-${tier}-listen${idx}.json`;
  const data = await loadSeedJson<SeedListenFile>(fileName);
  // Hand-curated demo seeds are exempt from the per-claim citation check:
  // they carry source links but predate verified excerpts. useAINuggets
  // marks their sources `curated` so the display filter lets them through.
  return data?.nuggets?.length ? withMentions(slug, data.nuggets) : null;
}

/**
 * Returns seed companion data for a demo track, or `null` for non-demo tracks.
 */
export async function getSeedCompanion(
  artist: string,
  title: string,
  tier: Tier
): Promise<SeedCompanionFile | null> {
  const slug = SEED_TRACKS[`${artist}::${title}`];
  if (!slug) return null;

  const fileName = `${slug}-${tier}-companion.json`;
  const data = await loadSeedJson<SeedCompanionFile>(fileName);
  const nuggets = data?.nuggets.filter(n => hasFactEvidence(n, { url: n.sourceUrl, citation: n.citation }));
  return nuggets?.length ? { ...data!, nuggets } : null;
}
