import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Play, X } from "lucide-react";
import { homeStories, type HomeArtist, type HomeSong } from "@/lib/stories/homeStories";
import { storySource, type PublishedStory } from "@/lib/stories/reader";
import { useStoriesEnvironment } from "@/hooks/useStoriesEnvironment";

const LABEL: Record<PublishedStory["kind"], string> = {
  artist: "The artist", discovery: "Play next", track: "The song", album: "The album",
};

function Chip({ kind }: { kind: PublishedStory["kind"] }) {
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
export default function HomeStoriesRail({ songs, onPlay }: { songs: HomeSong[]; onPlay: (song: HomeSong) => void }) {
  const environment = useStoriesEnvironment();
  const [artists, setArtists] = useState<HomeArtist[]>([]);
  const [open, setOpen] = useState<{ artist: HomeArtist; story: PublishedStory }>();
  const key = JSON.stringify(songs.map(song => [song.uri, song.subtitle, song.title]));

  useEffect(() => {
    if (!songs.length) return;
    const control = new AbortController();
    homeStories(songs, control.signal).then(found => {
      // A failed refresh keeps the cards already on screen.
      if (!control.signal.aborted && found.length) setArtists(found);
    }).catch(() => {});
    return () => control.abort();
    // `key` is the songs' identity; the array itself is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, environment]);

  useEffect(() => { setArtists([]); setOpen(undefined); }, [environment]);

  if (!artists.length) return null;
  const source = open && storySource(open.story);
  return (
    <section className="mt-8">
      <h2 className="mb-4 text-[13px] font-semibold uppercase tracking-[0.14em] text-white/50">Your artists, lately</h2>
      {artists.map(artist => (
        <div key={artist.name} className="mb-7">
          <div className="mb-3 flex items-center gap-3">
            <img src={artist.song.image || artist.stories[0].imageUrl} alt="" className="h-11 w-11 rounded-full object-cover" />
            <p className="text-[19px] font-bold">{artist.name}</p>
          </div>
          <div className="-mx-5 flex gap-3 overflow-x-auto scrollbar-hide px-5">
            {artist.stories.map(story => (
              <button key={story.id} onClick={() => setOpen({ artist, story })}
                className="relative h-44 w-[78%] max-w-[300px] flex-shrink-0 overflow-hidden rounded-2xl border border-white/10 text-left">
                <img src={story.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/10" />
                <div className="absolute left-3 top-3"><Chip kind={story.kind} /></div>
                <div className="absolute inset-x-3 bottom-3">
                  <p className="line-clamp-2 text-[15px] font-bold leading-snug">{story.headline}</p>
                  <p className="mt-1 truncate text-xs text-white/65">{story.text}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {open && source && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog" aria-modal="true" aria-label={open.story.headline} onClick={() => setOpen(undefined)}>
          <div className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-black text-white"
            onClick={event => event.stopPropagation()}>
            <div className="relative">
              <img src={open.story.imageUrl} alt="" className="h-56 w-full rounded-t-3xl object-cover" />
              <div className="absolute left-3 top-3"><Chip kind={open.story.kind} /></div>
              <button onClick={() => setOpen(undefined)} aria-label="Close"
                className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 backdrop-blur">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50">{open.artist.name}</p>
              <p className="mt-2 text-[21px] font-bold leading-tight">{open.story.headline}</p>
              <p className="mt-3 text-[15px] leading-relaxed text-white/75">{open.story.text}</p>
              <a href={source.url} target="_blank" rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 text-xs text-white/55 underline underline-offset-2">
                Source: {source.publisher} <ExternalLink className="h-3 w-3" />
              </a>
              <button onClick={() => { const song = open.artist.song; setOpen(undefined); onPlay(song); }}
                className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-white/5 p-3 text-left">
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-black">
                  <Play className="h-4 w-4 fill-current" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">Play {open.artist.song.title}</span>
                  <span className="block truncate text-xs text-white/55">{open.artist.song.subtitle} · more stories as you listen</span>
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
