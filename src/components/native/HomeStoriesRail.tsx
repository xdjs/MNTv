import { firstPlayEnabled } from "@/lib/stories/firstPlayEnabled";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Loader2, Play, X } from "lucide-react";
import { homeStories, type HomeArtist, type HomeSong } from "@/lib/stories/homeStories";
import { storySource, type PublishedStory } from "@/lib/stories/reader";
import { useStoriesEnvironment } from "@/hooks/useStoriesEnvironment";

// Browsing stays read-only except in an explicitly enabled staging review.
const RESEARCH = import.meta.env.VITE_RESEARCH_ON_HOME === "true" && firstPlayEnabled();

type Kind = PublishedStory["kind"] | "new-release" | "collab";
/** One card: a saved story, or a release from the catalog. */
type Card = {
  id: string; kind: Kind; headline: string; text: string; imageUrl?: string;
  song: HomeSong; source?: { url: string; label: string };
};

const LABEL: Record<Kind, string> = {
  artist: "The artist", discovery: "Play next", track: "The song", album: "The album",
  "new-release": "New release", collab: "Collab",
};

function cards(artist: HomeArtist): Card[] {
  const release = artist.release;
  return [
    ...(release ? [{
      id: "release:" + release.song.uri, kind: release.kind, headline: release.headline, text: release.text,
      imageUrl: release.imageUrl, song: release.song,
      source: release.url ? { url: release.url, label: "Apple Music" } : undefined,
    } satisfies Card] : []),
    ...artist.stories.map((story): Card => {
      const source = storySource(story);
      return {
        id: story.id, kind: story.kind, headline: story.headline, text: story.text, imageUrl: story.imageUrl,
        song: artist.song, source: { url: source.url, label: source.publisher },
      };
    }),
  ];
}

function Chip({ kind }: { kind: Kind }) {
  return (
    <span className="rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/90 backdrop-blur">
      {LABEL[kind]}
    </span>
  );
}

/**
 * "Your artists, lately" on the iPhone home: saved stories for the artists
 * behind the listener's own songs. A card opens the story to read; its play
 * button starts that artist's song and the rest of their stories.
 */
export default function HomeStoriesRail({ songs, apple = false, onPlay, onStatus }: {
  songs: HomeSong[]; apple?: boolean; onPlay: (song: HomeSong) => void;
  /** For the opening splash: loading, then ready with a first artist or empty with none. */
  onStatus?: (status: "loading" | "ready" | "empty") => void;
}) {
  const environment = useStoriesEnvironment();
  const [artists, setArtists] = useState<HomeArtist[]>([]);
  const [pending, setPending] = useState<{ done: number; total: number; researching: number }>();
  const [open, setOpen] = useState<{ artist: HomeArtist; card: Card }>();
  const [settled, setSettled] = useState<boolean>();
  const key = JSON.stringify(songs.map(song => [song.uri, song.subtitle, song.title]));

  const shownFor = useRef(environment);
  useEffect(() => {
    // Cards from the other API never stay on screen after a switch.
    if (shownFor.current !== environment) {
      shownFor.current = environment;
      setArtists([]);
      setOpen(undefined);
    }
    setPending(undefined);
    if (!songs.length) return;
    setSettled(false);
    const control = new AbortController();
    homeStories(songs, control.signal, apple, progress => {
      if (control.signal.aborted) return;
      setPending({ done: progress.done, total: progress.total, researching: progress.researching });
      // Artists appear as each one is ready, never fewer than are already shown.
      setArtists(shown => progress.artists.length >= shown.length ? progress.artists : shown);
    }, RESEARCH && environment === "staging").then(found => {
      if (control.signal.aborted) return;
      setPending(undefined);
      setSettled(true);
      // A failed refresh keeps the cards already on screen.
      if (found.length) setArtists(found);
    }).catch(() => { if (!control.signal.aborted) { setPending(undefined); setSettled(true); } });
    return () => control.abort();
    // `key` is the songs' identity; the array itself is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, environment, apple]);


  const status = artists.length ? "ready" : settled ? "empty" : settled === false ? "loading" : undefined;
  useEffect(() => { if (status) onStatus?.(status); }, [status, onStatus]);

  const loading = !!pending && pending.done < pending.total;
  const researching = pending?.researching ?? 0;
  if (!artists.length && !loading && !researching) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-4 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-white/50">
        Your artists, lately
        {(loading || researching > 0) && (
          <span className="flex items-center gap-1.5 normal-case tracking-normal text-primary/80" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {loading ? `${pending.done} of ${pending.total} ready`
              : `Researching ${researching} ${researching === 1 ? "artist" : "artists"}`}
          </span>
        )}
      </h2>
      {(loading || researching > 0) && !artists.length && [0, 1].map(row => (
        <div key={row} className="mb-7" aria-hidden>
          <div className="mb-3 flex items-center gap-3">
            <div className="h-11 w-11 animate-pulse rounded-full bg-white/10" />
            <div className="h-4 w-28 animate-pulse rounded bg-white/10" />
          </div>
          <div className="h-44 w-[78%] max-w-[300px] animate-pulse rounded-2xl bg-white/5" />
        </div>
      ))}
      {artists.map(artist => (
        <div key={artist.name} className="mb-7">
          <div className="mb-3 flex items-center gap-3">
            <img src={artist.image || artist.song.image || cards(artist)[0]?.imageUrl} alt=""
              className="h-11 w-11 rounded-full bg-white/10 object-cover" />
            <p className="text-[19px] font-bold">{artist.name}</p>
          </div>
          <div className="-mx-5 flex gap-3 overflow-x-auto scrollbar-hide px-5">
            {cards(artist).map(card => (
              <button key={card.id} onClick={() => setOpen({ artist, card })}
                className="relative h-44 w-[78%] max-w-[300px] flex-shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-white/5 text-left">
                {card.imageUrl && <img src={card.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
                <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/10" />
                <div className="absolute left-3 top-3"><Chip kind={card.kind} /></div>
                <div className="absolute inset-x-3 bottom-3">
                  <p className="line-clamp-2 text-[15px] font-bold leading-snug">{card.headline}</p>
                  <p className="mt-1 truncate text-xs text-white/65">{card.text}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog" aria-modal="true" aria-label={open.card.headline} onClick={() => setOpen(undefined)}>
          <div className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-black text-white"
            onClick={event => event.stopPropagation()}>
            <div className="relative">
              {open.card.imageUrl
                ? <img src={open.card.imageUrl} alt="" className="h-56 w-full rounded-t-3xl object-cover" />
                : <div className="h-20" />}
              <div className="absolute left-3 top-3"><Chip kind={open.card.kind} /></div>
              <button onClick={() => setOpen(undefined)} aria-label="Close"
                className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 backdrop-blur">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50">{open.artist.name}</p>
              <p className="mt-2 text-[21px] font-bold leading-tight">{open.card.headline}</p>
              <p className="mt-3 text-[15px] leading-relaxed text-white/75">{open.card.text}</p>
              {open.card.source && (
                <a href={open.card.source.url} target="_blank" rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-1.5 text-xs text-white/55 underline underline-offset-2">
                  Source: {open.card.source.label} <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <button onClick={() => { const song = open.card.song; setOpen(undefined); onPlay(song); }}
                className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-white/5 p-3 text-left">
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-black">
                  <Play className="h-4 w-4 fill-current" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">Play {open.card.song.title}</span>
                  <span className="block truncate text-xs text-white/55">{open.card.song.subtitle} · more stories as you listen</span>
                </span>
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
