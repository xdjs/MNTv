// PROTOTYPE — one view of "the listener's music app" for the iOS shell, so
// home and the floating player work the same for Spotify (App Remote) and
// Apple Music (native MusicKit).
import { useCallback, useEffect, useRef, useState } from "react";
import { SpotifyRemote, configureSpotifyRemote, type RemoteContentSection } from "./spotifyRemote";
import { AppleMusic, rememberAppleStorefront, type AppleMusicStatus } from "./appleMusic";

export type NativeService = "Spotify" | "Apple Music";

const SERVICE_KEY = "mntv.musicService";

/** The service the listener picked after logging in, or null before they choose. */
export function readChosenService(): NativeService | null {
  const v = localStorage.getItem(SERVICE_KEY);
  return v === "Spotify" || v === "Apple Music" ? v : null;
}

export function saveChosenService(service: NativeService) {
  localStorage.setItem(SERVICE_KEY, service);
  window.dispatchEvent(new Event("mntv-service-changed"));
}

/** The chosen service, kept in sync when it changes elsewhere in the app. */
export function useChosenService(): NativeService | null {
  const [service, setService] = useState(readChosenService);
  useEffect(() => {
    const sync = () => setService(readChosenService());
    window.addEventListener("mntv-service-changed", sync);
    return () => window.removeEventListener("mntv-service-changed", sync);
  }, []);
  return service;
}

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

  // Spotify
  useEffect(() => {
    if (service !== "Spotify") return;
    setNowPlaying(null);
    setSections([]);
    const handles: { remove: () => void }[] = [];
    const loadRows = () =>
      SpotifyRemote.getRecommended()
        .then(({ sections }) => setSections(sections.map(musicOnly).filter((x) => x.items.length > 0 && !NON_MUSIC.test(x.title))))
        .catch(() => {});
    configureSpotifyRemote().then(({ installed }) => setSpotifyInstalled(installed)).catch(() => {});
    SpotifyRemote.getState().then((s) => {
      setSpotifyInstalled(s.installed);
      if (s.state && !s.state.isAd && !s.state.isEpisode) onState({ ...s.state });
      if (showRecommendations && s.connected) loadRows();
    }).catch(() => {});
    SpotifyRemote.addListener("playerState", (s) => {
      if (!s.isAd && !s.isEpisode) onState({ ...s });
    }).then((h) => handles.push(h));
    SpotifyRemote.addListener("connection", (e) => { if (showRecommendations && e.status === "connected") loadRows(); })
      .then((h) => handles.push(h));
    return () => handles.forEach((h) => h.remove());
  }, [service, onState, showRecommendations]);

  // Apple Music
  useEffect(() => {
    if (service !== "Apple Music") return;
    setNowPlaying(null);
    setSections([]);
    const handles: { remove: () => void }[] = [];
    const toNow = (s: { uri: string; title: string; artist: string; album: string; albumArt?: string; durationMs: number; positionMs: number; isPaused: boolean; receivedAt: number }): NowPlaying =>
      ({ ...s, canSkipNext: true });
    AppleMusic.getStatus().then((st) => {
      setAppleStatus(st);
      rememberAppleStorefront(st);
      if (st.status !== "authorized") return;
      AppleMusic.getState().then((r) => { if (r.state?.uri) onState(toNow(r.state)); }).catch(() => {});
      if (showRecommendations) AppleMusic.getRecommended().then(({ sections }) => setSections(sections)).catch(() => {});
    }).catch(() => {});
    AppleMusic.addListener("playerState", (s) => { if (s.uri) onState(toNow(s)); }).then((h) => handles.push(h));
    return () => handles.forEach((h) => h.remove());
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
    if (service === "Apple Music") {
      AppleMusic.authorize().then((st) => {
        setAppleStatus(st);
        rememberAppleStorefront(st);
        if (st.status === "authorized") {
          AppleMusic.getState().then((r) => { if (r.state?.uri) onState({ ...r.state, canSkipNext: true }); }).catch(() => {});
          if (showRecommendations) AppleMusic.getRecommended().then(({ sections }) => setSections(sections)).catch(() => {});
        }
      }).catch(() => {});
    }
  }, [service, spotifyInstalled, onState, showRecommendations]);

  const playItem = useCallback((item: { uri: string }, onFollow: (np: NowPlaying) => void) => {
    follow.current = { from: nowPlaying?.uri ?? "", cb: onFollow };
    const started = service === "Apple Music" ? AppleMusic.play({ uri: item.uri }) : SpotifyRemote.play({ uri: item.uri });
    started.catch(() => { follow.current = null; });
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
