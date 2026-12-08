import { Link } from "react-router-dom";
import { splitArtistMentions } from "@/lib/splitArtistMentions";

/** Nugget copy with each mentioned artist linked to their artist page.
 *  `/artist/real::<name>` resolves on the listener's own service, so the
 *  link works for Spotify and Apple Music alike. */
export default function ArtistMentionText({ text, artists = [] }: { text: string; artists?: string[] }) {
  return (
    <>
      {splitArtistMentions(text, artists).map((s, i) =>
        s.artist ? (
          <Link
            key={i}
            to={`/artist/real::${encodeURIComponent(s.artist)}`}
            onClick={(e) => e.stopPropagation()}
            className="text-white/90 underline decoration-primary/70 underline-offset-2"
          >
            {s.text}
          </Link>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}
