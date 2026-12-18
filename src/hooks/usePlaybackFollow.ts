import { useEffect, useRef, type MutableRefObject } from "react";
import type { SpotifyStateTrack } from "@/lib/engines/SpotifyPlaybackEngine";
import { buildListenRoute } from "@/lib/listenRoute";

type Input = {
  route: string | null;
  loaded: string | null;
  reported: SpotifyStateTrack | null | undefined;
  playing: boolean;
  navigating: MutableRefObject<boolean>;
  navigate: (route: string) => void;
};

/** Follow a provider skip and suppress the old route's stories until the two agree. */
export function usePlaybackFollow({ route, loaded, reported, playing, navigating, navigate }: Input) {
  const observed = useRef<{
    route: string | null; prior?: string; previousLoad: string | null; confirmed: boolean; started: number;
  }>();
  useEffect(() => {
    if (!observed.current || observed.current.route !== route) {
      observed.current = {
        route, prior: reported?.spotifyUri, previousLoad: loaded, confirmed: false, started: Date.now(),
      };
    }
    const current = observed.current;
    if (!route || !reported?.spotifyUri) return;
    if (reported.spotifyUri === route) {
      current.confirmed = true;
      return;
    }
    if (loaded !== route || navigating.current) return;
    // On a manual selection the player can still be reporting the old song.
    // Once it has acknowledged this route, even a very fast skip is genuine.
    if (!current.confirmed && (!playing || current.prior === reported.spotifyUri ||
        current.previousLoad === reported.spotifyUri)) return;
    const follow = () => {
      if (navigating.current) return;
      navigating.current = true;
      navigate(buildListenRoute({
        artist: reported.artist, title: reported.title, album: reported.album, uri: reported.spotifyUri,
        streamingService: reported.spotifyUri.startsWith("apple:") ? "Apple Music" : "Spotify",
      }));
    };
    const delay = current.confirmed ? 0 : 2000 - (Date.now() - current.started);
    if (delay <= 0) return follow();
    const timer = window.setTimeout(follow, delay);
    return () => window.clearTimeout(timer);
  }, [route, loaded, reported, playing, navigating, navigate]);

  return reported === null || (!!reported && reported.spotifyUri !== route) ||
    (playing && !!loaded && loaded !== route);
}
