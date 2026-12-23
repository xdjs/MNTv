import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { TrackMeta } from "@/contexts/PlayerContext";
import { webAlbum } from "@/lib/webAlbum";
import { isNativeApp } from "@/lib/native/spotifyRemote";

type Player = {
  service?: string;
  current: string | null;
  load: (target: { trackUri: string }) => void;
  describe: (item: TrackMeta) => void;
  remember: (route: string) => void;
};

/** Reuse the exact catalog page that started playback. Keep the queue in the
 * player so it continues when the listener goes back to browsing. */
export function useWebAlbum({ service, current, load, describe, remember }: Player) {
  const location = useLocation();
  const navigate = useNavigate();
  const listening = location.pathname.startsWith("/listen/");
  const queue = useRef<ReturnType<typeof webAlbum>>();
  const [hasPrevious, setPrevious] = useState(false);

  useEffect(() => {
    queue.current = undefined;
    setPrevious(false);
  }, [service]);

  useEffect(() => {
    if (!listening || isNativeApp()) return;
    const { albumSelection, followSpotify } = location.state || {};
    if (albumSelection) {
      const { source, album, tracks, index } = albumSelection;
      const expected = source === "apple" ? "Apple Music" : "Spotify";
      queue.current = service === expected && Array.isArray(tracks)
        ? webAlbum(source, album, tracks, tracks[index]) : undefined;
    }
    const uri = queue.current?.current.trackUri;
    if (followSpotify || !uri || !location.pathname.endsWith("::" + encodeURIComponent(uri))) {
      queue.current = undefined;
    }
    setPrevious(!!queue.current?.hasPrevious);
  }, [listening, location, service]);

  const step = useCallback((direction: 1 | -1, from = current) => {
    const next = queue.current?.step(from, direction);
    if (!next) return false;
    queue.current = next;
    setPrevious(next.hasPrevious);
    const { route, ...item } = next.current;
    if (listening) navigate(route);
    else {
      load(item);
      describe({ ...item, route });
      remember(route);
    }
    return true;
  }, [current, listening, navigate, load, describe, remember]);

  return { hasPrevious, step };
}
