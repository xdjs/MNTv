// PROTOTYPE — one view of "the listener's music app" for the iOS shell, so
// home and the floating player work the same for Spotify (App Remote) and
// Apple Music (native MusicKit).
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { SpotifyRemote, configureSpotifyRemote, type RemoteContentSection } from "./spotifyRemote";
import { AppleMusic, rememberAppleStorefront, type AppleMusicStatus } from "./appleMusic";

import { isNativeSong } from "./isNativeSong";
import type { NativeService } from "./service";
export { readChosenService, saveChosenService, useChosenService, type NativeService } from "./service";

export interface NowPlaying {
  uri: string;
  title: string;
  artist: string;
  album: string;
  albumArt?: string;
  durationMs: number;
  positionMs: number;
  isPaused: boolean;
  receivedAt: number;
  canSkipNext: boolean;
}

/** What home shows before the service can report anything. */
export type SetupNeed =
  | { kind: "getSpotify" }
  | { kind: "wakeSpotify" }
  | { kind: "allowAppleMusic" }
  | { kind: "appleMusicDenied" }
  | { kind: "appleSubscription" };

export interface NativeMusic {
  nowPlaying: NowPlaying | null;
  sections: RemoteContentSection[];
  setup: SetupNeed | null;
  /** Run the setup step (wake Spotify, ask for Apple Music permission...). */
  runSetup: () => void;
  /** Play a row item. Songs open straight away; albums and playlists start
   *  in the music app and onFollow gets the first song it plays. */
  playItem: (item: { uri: string }, onFollow: (np: NowPlaying) => void) => void;
  toggle: () => void;
  seek: (seconds: number) => void;
  next: () => void;
}

// Spotify's home also carries podcasts, audiobooks, DJ and Wrapped; MNTV
// only shows music rows.
const NON_MUSIC = /\b(DJ|Wrapped|audiobooks?|podcasts?|episodes?|shows?)\b|listeners of|iDJ/i;
const musicOnly = (section: RemoteContentSection): RemoteContentSection => ({
  ...section,
  items: section.items.filter((i) => !/^spotify:(show|episode|audiobook|chapter):/.test(i.uri)),
});

export function useNativeMusic(service: NativeService | null, showRecommendations = false): NativeMusic {
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const [sections, setSections] = useState<RemoteContentSection[]>([]);
  const [spotifyInstalled, setSpotifyInstalled] = useState(true);
  const [appleStatus, setAppleStatus] = useState<AppleMusicStatus | null>(null);
  const follow = useRef<{ from: string; cb: (np: NowPlaying) => void } | null>(null);

  const onState = useCallback((np: NowPlaying) => {
    setNowPlaying(np);
    const f = follow.current;
    if (f && np.uri && np.uri !== f.from) {
      follow.current = null;
      f.cb(np);
    }
  }, []);

  const requestAppleAccess = useRef<(() => void) | null>(null);

  // Each subscription owns its own callbacks. Capacitor may resolve a listener,
  // initial state or personal row request after a switch or logout.
  useLayoutEffect(() => {
    setNowPlaying(null);
    setSections([]);
    setAppleStatus(null);
    setSpotifyInstalled(true);
    if (!service) return;
    let active = true;
    let receivedEvent = false;
    const handles: { remove: () => Promise<void> }[] = [];
    const listen = (pending: Promise<typeof handles[number]>) => {
      pending.then(h => {
        if (active) handles.push(h);
        else void h.remove();
      }).catch(() => {});
    };
    if (service === "Spotify") {
      const loadRows = () => {
        if (!showRecommendations || !active) return;
        SpotifyRemote.getRecommended().then(({ sections }) => {
          if (active) setSections(sections.map(musicOnly).filter(x => x.items.length && !NON_MUSIC.test(x.title)));
        }).catch(() => {});
      };
      configureSpotifyRemote().then(({ installed }) => {
        if (active) setSpotifyInstalled(installed);
      }).catch(() => {});
      SpotifyRemote.getState().then(s => {
        if (!active) return;
        setSpotifyInstalled(s.installed);
        if (!receivedEvent && s.state && isNativeSong(s.state)) onState(s.state);
        if (s.connected) loadRows();
      }).catch(() => {});
      listen(SpotifyRemote.addListener("playerState", s => {
        if (!active) return;
        receivedEvent = true;
        if (!isNativeSong(s)) setNowPlaying(null);
        else onState(s);
      }));
      listen(SpotifyRemote.addListener("connection", e => { if (e.status === "connected") loadRows(); }));
    } else {
      const refresh = (st: AppleMusicStatus) => {
        if (!active) return;
        setAppleStatus(st);
        rememberAppleStorefront(st);
        if (st.status !== "authorized") return;
        AppleMusic.getState().then(({ state }) => {
          if (active && !receivedEvent && state && isNativeSong(state)) onState({ ...state, canSkipNext: true });
        }).catch(() => {});
        if (showRecommendations) AppleMusic.getRecommended().then(({ sections }) => {
          if (active) setSections(sections);
        }).catch(() => {});
      };
      AppleMusic.getStatus().then(refresh).catch(() => {});
      requestAppleAccess.current = () => { AppleMusic.authorize().then(refresh).catch(() => {}); };
      listen(AppleMusic.addListener("playerState", s => {
        if (!active) return;
        receivedEvent = true;
        if (isNativeSong(s)) onState({ ...s, canSkipNext: true });
        else setNowPlaying(null);
      }));
    }
    return () => {
      active = false;
      follow.current = null;
      requestAppleAccess.current = null;
      handles.forEach(h => { void h.remove(); });
    };
  }, [service, onState, showRecommendations]);

  const setup: SetupNeed | null =
    service === "Spotify"
      ? !spotifyInstalled ? { kind: "getSpotify" }
        : !nowPlaying && sections.length === 0 ? { kind: "wakeSpotify" } : null
      : service === "Apple Music" && appleStatus
        ? appleStatus.status === "notDetermined" ? { kind: "allowAppleMusic" }
          : appleStatus.status !== "authorized" ? { kind: "appleMusicDenied" }
          : !appleStatus.canPlay ? { kind: "appleSubscription" } : null
        : null;

  const runSetup = useCallback(() => {
    if (service === "Spotify") {
      if (!spotifyInstalled) SpotifyRemote.showGetSpotify().catch(() => {});
      else SpotifyRemote.resume().catch(() => {});
      return;
    }
    requestAppleAccess.current?.();
  }, [service, spotifyInstalled]);

  const playItem = useCallback((item: { uri: string }, onFollow: (np: NowPlaying) => void) => {
    const pending = { from: nowPlaying?.uri ?? "", cb: onFollow };
    follow.current = pending;
    const started = service === "Apple Music" ? AppleMusic.play({ uri: item.uri }) : SpotifyRemote.play({ uri: item.uri });
    started.catch(() => { if (follow.current === pending) follow.current = null; });
  }, [service, nowPlaying?.uri]);

  const toggle = useCallback(() => {
    if (!nowPlaying) return;
    if (service === "Apple Music") (nowPlaying.isPaused ? AppleMusic.resume() : AppleMusic.pause()).catch(() => {});
    else (nowPlaying.isPaused ? SpotifyRemote.resume() : SpotifyRemote.pause()).catch(() => {});
  }, [service, nowPlaying]);

  const seek = useCallback((seconds: number) => {
    const positionMs = Math.round(seconds * 1000);
    (service === "Apple Music" ? AppleMusic.seek({ positionMs }) : SpotifyRemote.seek({ positionMs })).catch(() => {});
  }, [service]);

  const next = useCallback(() => {
    (service === "Apple Music" ? AppleMusic.skipNext() : SpotifyRemote.skipNext()).catch(() => {});
  }, [service]);

  return { nowPlaying, sections, setup, runSetup, playItem, toggle, seek, next };
}
