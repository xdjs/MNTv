import { useWebAlbum } from "@/hooks/useWebAlbum";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { createContext, useContext, useRef, useState, useCallback, useEffect, useMemo, type ReactNode } from "react";
import { useSpotifyToken } from "@/hooks/useSpotifyToken";
import { useAppleMusicToken } from "@/hooks/useAppleMusicToken";
import { useUserProfile } from "@/hooks/useMusicNerdState";
import { useCurrentlyPlaying, type ExternalTrack } from "@/hooks/useCurrentlyPlaying";
import { SpotifyPlaybackEngine, type SpotifyStateTrack } from "@/lib/engines/SpotifyPlaybackEngine";
import { AppleMusicPlaybackEngine } from "@/lib/engines/AppleMusicPlaybackEngine";
import { AppRemotePlaybackEngine } from "@/lib/engines/AppRemotePlaybackEngine";
import { AppleNativePlaybackEngine } from "@/lib/engines/AppleNativePlaybackEngine";
import { usePlayerGateOpen } from "@/lib/native/playerGate";
import { SpotifyRemote, isNativeApp } from "@/lib/native/spotifyRemote";
import { getServiceFromUri } from "@/lib/trackUri";
import { SHARED_STORIES } from "@/lib/stories/reader";
import type { PlaybackEngine, ServiceType } from "@/lib/engines/types";
import type { Nugget, Source } from "@/mock/types";

// Re-export for consumers that import from PlayerContext
export type { SpotifyStateTrack } from "@/lib/engines/SpotifyPlaybackEngine";

// ── In-memory nugget cache (survives navigation, not page refresh) ──
export interface CachedNuggets {
  nuggets: Nugget[];
  sources: Map<string, Source>;
  listenCount: number;
}

// ── Companion nugget shape (session-accumulated per track) ─────────
export interface CompanionNugget {
  id: string;
  timestamp: number;
  headline: string;
  text: string;
  category: string;
  listenUnlockLevel: number;
  sourceName: string;
  sourceUrl: string;
  imageUrl?: string;
  imageCaption?: string;
}

// ── Types ─────────────────────────────────────────────────────────────

export type ActivePlayer = ServiceType;

export interface TrackMeta {
  trackId: string;
  route?: string;
  title: string;
  artist: string;
  coverArtUrl: string;
  album?: string;
  trackUri?: string;
}

interface PlayerState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  activePlayer: ActivePlayer;
  spotifyReady: boolean;
  currentTrackUri: string | null;
  currentTrack: TrackMeta | null;
  /** Previous track route (for "go back" button). Null if no history. */
  prevTrackRoute: string | null;
  /** Track playing on an external Spotify device (phone, etc.) */
  externalPlayback: ExternalTrack | null;
  /** True when user navigated from external playback — skip auto-play */
  isExternalListenMode: boolean;
  /** Undefined until a playback report. Null when the player explicitly leaves music. */
  spotifyStateTrack: SpotifyStateTrack | null | undefined;
  unavailableItem?: boolean;
  spotifyRetryUri?: string | null;
  /** Whether the NowPlayingBar has d-pad focus (shared between Browse/NowPlayingBar) */
  nowPlayingFocused: boolean;
  /** Which element within NowPlayingBar is focused (0=track-info, 1=prev, 2=play, 3=next) */
  nowPlayingFocusIndex: number;
}

interface PlayerActions {
  loadTrack: (opts: { trackUri?: string }) => void;
  /** Sync state to match an externally-changed track (no pause/restart). */
  syncExternalTrack: (trackUri: string) => void;
  setCurrentTrack: (meta: TrackMeta | null) => void;
  setOnEnded: (cb: (() => void) | null) => void;
  /** Push current route to history so prev button works across navigations. */
  pushTrackHistory: (route: string) => void;
  albumPrevious: boolean;
  stepAlbum: (direction: 1 | -1, from?: string | null) => boolean;
  /** Pop and return the previous track route. */
  popTrackHistory: () => string | null;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (seconds: number) => void;
  stop: () => void;
  /** In-memory nugget cache — survives navigation between pages */
  getNuggetCache: (key: string) => CachedNuggets | undefined;
  setNuggetCache: (key: string, entry: CachedNuggets) => void;
  clearNuggetCache: () => void;
  /** Track completion flags — set when onEnded fires */
  markTrackCompleted: (key: string) => void;
  isTrackCompleted: (key: string) => boolean;
  clearTrackCompleted: (key: string) => void;
  /** Session-scoped listen count per track (persists across navigation) */
  getTrackListenCount: (key: string) => number;
  setTrackListenCount: (key: string, count: number) => void;
  /** Accumulated companion nuggets per track (session-scoped) */
  getCompanionNuggets: (key: string) => CompanionNugget[];
  appendCompanionNuggets: (key: string, nuggets: CompanionNugget[]) => void;
  clearCompanionNuggets: (key: string) => void;
  /** Session-scoped companion short ID cache — survives navigation */
  getCompanionShortId: (key: string) => string | undefined;
  setCompanionShortId: (key: string, shortId: string) => void;
  /** Session history — track skip-repeat filtering */
  addToSessionHistory: (artist: string, title: string) => void;
  isInSessionHistory: (artist: string, title: string) => boolean;
  /** NowPlayingBar d-pad focus control */
  setNowPlayingFocused: (focused: boolean) => void;
  setNowPlayingFocusIndex: (index: number) => void;
}

type PlayerContextType = PlayerState & PlayerActions;

const PlayerContext = createContext<PlayerContextType | null>(null);

export function usePlayer(): PlayerContextType {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used within PlayerProvider");
  return ctx;
}

// ── Provider ──────────────────────────────────────────────────────────

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { hasSpotifyToken, getValidToken } = useSpotifyToken();
  const { hasMusicToken, getDeveloperToken } = useAppleMusicToken();
  const { profile } = useUserProfile();

  // Playback engine ref (Spotify or Apple Music — selected by profile service)
  const engineRef = useRef<PlaybackEngine | null>(null);

  // Playback state (driven by engine callbacks — generic across services)
  const [spReady, setSpReady] = useState(false);
  const [spPlaying, setSpPlaying] = useState(false);
  const [spTime, setSpTime] = useState(0);
  const [spDuration, setSpDuration] = useState(0);
  const [spDeviceId, setSpDeviceId] = useState<string | null>(null);

  // Active player tracking
  const [activePlayer, setActivePlayer] = useState<ActivePlayer>("none");
  const [currentTrackUri, setCurrentTrackUri] = useState<string | null>(null);
  const [currentTrack, setCurrentTrack] = useState<TrackMeta | null>(null);
  const [unavailableItem, setUnavailableItem] = useState(false);
  const [spotifyRetryUri, setSpotifyRetryUri] = useState<string | null>(null);
  const [spotifyStateTrack, setSpotifyStateTrack] = useState<SpotifyStateTrack | null>();
  const onEndedRef = useRef<(() => void) | null>(null);
  const backgroundEnd = useRef<() => void>();
  const onWebEnd = useCallback(() => (onEndedRef.current ?? backgroundEnd.current)?.(), []);

  // Stable ref for track URI (avoids stale closures)
  const currentTrackUriRef = useRef<string | null>(null);
  currentTrackUriRef.current = currentTrackUri;

  // External playback detection — Spotify-only (Apple Music has no cross-device API)
  // Preserve follow mode across a refresh and browser history. A new
  // selection has no flag and takes ownership of playback as usual.
  const location = useLocation();
  const navigate = useNavigate();
  const isExternalListenMode = location.pathname.startsWith("/listen/") &&
    location.state?.followSpotify === true && !isNativeApp() && profile?.streamingService === "Spotify";
  const externalTrack = useCurrentlyPlaying({
    suppressPolling: activePlayer !== "none" || profile?.streamingService !== "Spotify" || isNativeApp(),
    ownDeviceId: spDeviceId,
  });

  // In-memory nugget cache (useRef — no re-renders)
  const nuggetCacheRef = useRef<Map<string, CachedNuggets>>(new Map());
  const getNuggetCache = useCallback((key: string) => nuggetCacheRef.current.get(key), []);
  const setNuggetCache = useCallback((key: string, entry: CachedNuggets) => { nuggetCacheRef.current.set(key, entry); }, []);
  const clearNuggetCache = useCallback(() => { nuggetCacheRef.current.clear(); }, []);

  // Track completion flags (set when onEnded fires, cleared when new nuggets generate)
  const trackCompletedRef = useRef<Set<string>>(new Set());
  const markTrackCompleted = useCallback((key: string) => { trackCompletedRef.current.add(key); }, []);
  const isTrackCompleted = useCallback((key: string) => trackCompletedRef.current.has(key), []);
  const clearTrackCompleted = useCallback((key: string) => { trackCompletedRef.current.delete(key); }, []);

  // Session-scoped listen count per track (persists across navigation within the session)
  const trackListenCountRef = useRef<Map<string, number>>(new Map());
  const getTrackListenCount = useCallback((key: string) => trackListenCountRef.current.get(key) || 0, []);
  const setTrackListenCount = useCallback((key: string, count: number) => { trackListenCountRef.current.set(key, count); }, []);

  // Accumulated companion nuggets per track (session-scoped)
  const companionAccRef = useRef<Map<string, CompanionNugget[]>>(new Map());
  const getCompanionNuggets = useCallback((key: string) => companionAccRef.current.get(key) || [], []);
  const appendCompanionNuggets = useCallback((key: string, nuggets: CompanionNugget[]) => {
    const existing = companionAccRef.current.get(key) || [];
    const existingIds = new Set(existing.map((n: CompanionNugget) => n.id));
    const newOnes = nuggets.filter((n: CompanionNugget) => !existingIds.has(n.id));
    companionAccRef.current.set(key, [...existing, ...newOnes]);
  }, []);
  const clearCompanionNuggets = useCallback((key: string) => { companionAccRef.current.delete(key); }, []);

  // Session-scoped companion short ID cache (survives navigation)
  const companionShortIdRef = useRef<Map<string, string>>(new Map());
  const getCompanionShortId = useCallback((key: string) => companionShortIdRef.current.get(key), []);
  const setCompanionShortId = useCallback((key: string, shortId: string) => { companionShortIdRef.current.set(key, shortId); }, []);

  // Session history — tracks played this session (for skip-repeat filtering)
  const sessionHistoryRef = useRef<Set<string>>(new Set());
  const addToSessionHistory = useCallback((artist: string, title: string) => {
    sessionHistoryRef.current.add(`${artist.toLowerCase()}::${title.toLowerCase()}`);
  }, []);
  const isInSessionHistory = useCallback((artist: string, title: string) => {
    return sessionHistoryRef.current.has(`${artist.toLowerCase()}::${title.toLowerCase()}`);
  }, []);

  // NowPlayingBar d-pad focus (shared between Browse and NowPlayingBar)
  const [nowPlayingFocused, setNowPlayingFocused] = useState(false);
  const [nowPlayingFocusIndex, setNowPlayingFocusIndex] = useState(0);

  // Track history for prev button (persists across Listen re-mounts)
  const trackHistoryRef = useRef<string[]>([]);
  const [prevTrackRoute, setPrevTrackRoute] = useState<string | null>(null);

  const pushTrackHistory = useCallback((route: string) => {
    const history = trackHistoryRef.current;
    if (history[history.length - 1] !== route) {
      history.push(route);
    }
    setPrevTrackRoute(history.length > 1 ? history[history.length - 2] : null);
  }, []);

  const popTrackHistory = useCallback((): string | null => {
    const history = trackHistoryRef.current;
    if (history.length <= 1) return null;
    history.pop();
    const prev = history[history.length - 1] || null;
    setPrevTrackRoute(history.length > 1 ? history[history.length - 2] : null);
    return prev;
  }, []);

  // ── Spotify SDK audio-activation ────────────────────────────────────
  // Spotify's Web Playback SDK needs player.activateElement() called inside
  // a user gesture to unlock the iframe audio. Hard reloads satisfy this via
  // the load event; SPA navs don't, which is why the OLD inline PlayerContext
  // happened to work (direct page loads only) but the engine abstraction
  // exposes the gap when users click tiles/stories.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const activate = () => {
      const e = engineRef.current;
      const maybe = (e as unknown as { activateElement?: () => void } | null)?.activateElement;
      if (typeof maybe === "function") maybe.call(e);
    };
    // Capture so React's synthetic event system doesn't defer it — must
    // run inside the gesture's synchronous task.
    document.addEventListener("click", activate, { capture: true, passive: true });
    document.addEventListener("touchend", activate, { capture: true, passive: true });
    return () => {
      document.removeEventListener("click", activate, { capture: true } as EventListenerOptions);
      document.removeEventListener("touchend", activate, { capture: true } as EventListenerOptions);
    };
  }, []);

  // ── Engine init (on profile service change, if token available) ────
  //
  // Two string namespaces at play here — don't confuse them:
  //   • profile.streamingService: display label, "Spotify" | "Apple Music" | ""
  //     (matches the DB `streaming_service` column and onboarding UI)
  //   • engine.service (ServiceType): kebab-case id, "spotify" | "apple-music" | "none"
  //     (used for PlayerContext's activePlayer state and engine dispatch)
  //
  // Profile strings are translated to engine strings below; engine.service is
  // used downstream for setActivePlayer and syncExternalTrack guards.
  const gateOpen = usePlayerGateOpen();
  const service = isNativeApp() && !gateOpen ? undefined : profile?.streamingService;

  // Do not forward an old song URI or history to a newly connected player.
  useEffect(() => {
    if (!isNativeApp()) return;
    setCurrentTrackUri(null);
    setCurrentTrack(null);
    setSpotifyStateTrack(undefined);
    setSpotifyRetryUri(null);
    setUnavailableItem(false);
    setActivePlayer("none");
    setSpTime(0);
    setSpDuration(0);
    setSpPlaying(false);
    trackHistoryRef.current = [];
    setPrevTrackRoute(null);
  }, [service]);

  useEffect(() => {
    // Determine which engine to create based on profile service + token.
    // Apple Music and Spotify are mutually exclusive — only one engine at a time.

    // MusicKit owns MNTV's iOS queue and follows the Music app when it takes over.
    if (service === "Apple Music" && isNativeApp()) {
      const am = new AppleNativePlaybackEngine({
        onReady: () => {
          setSpReady(true);
          setSpDeviceId(null);
        },
        onSpotifyStateTrack: (track) => setSpotifyStateTrack(track),
        onCannotPlay: (reason) =>
          reason === "subscription"
            ? toast("Apple Music subscription needed", { description: "MNTV plays full songs through your Apple Music subscription." })
            : toast("Allow Apple Music", { description: "Turn on Media & Apple Music for MNTV in Settings to play songs." }),
        onError: (message) => toast.error(message),
      });
      const unsubState = am.onStateChange((state) => {
        setUnavailableItem(!!state.unavailableItem);
        setSpPlaying(state.isPlaying);
        setSpTime(state.currentTime);
        if (state.duration != null) setSpDuration(state.duration);
      });
      engineRef.current = am;
      am.init().catch((err) => {
        console.error("[Player] native Apple Music engine init failed:", err);
        if (engineRef.current === am) engineRef.current = null;
      });
      return () => {
        unsubState();
        am.cleanup();
        if (engineRef.current === am) engineRef.current = null;
        setSpReady(false);
        setSpDeviceId(null);
      };
    }

    if (service === "Apple Music" && hasMusicToken) {
      let cancelled = false;
      let currentEngine: AppleMusicPlaybackEngine | null = null;
      let unsubState: (() => void) | null = null;
      let unsubEnd: (() => void) | null = null;

      getDeveloperToken().then((devToken) => {
        if (cancelled || !devToken) return;
        const am = new AppleMusicPlaybackEngine({
          developerToken: devToken,
          onNowPlaying: (track) => setSpotifyStateTrack(track ?? undefined),
          onError: (message) => toast.error(message),
          onReady: () => {
            // Guard against late onReady firing after the effect was cancelled
            if (cancelled) return;
            setSpReady(true);
            setSpDeviceId(null);  // Apple Music has no device ID
          },
        });
        currentEngine = am;

        unsubState = am.onStateChange((state) => {
          setSpPlaying(state.isPlaying);
          setSpTime(state.currentTime);
          if (state.duration != null) setSpDuration(state.duration);
        });
        unsubEnd = am.onTrackEnd(onWebEnd);

        // Assign ref BEFORE init so the upgrade-to-engine effect can read
        // engineRef.current?.service when spReady flips later.
        engineRef.current = am;
        am.init().catch((err) => {
          console.error("[Player] Apple Music engine init failed:", err);
          // Prevent a broken engine from poisoning engineRef — downstream
          // code guards on spReady but this keeps the invariant clean.
          if (engineRef.current === am) engineRef.current = null;
        });
      });

      return () => {
        cancelled = true;
        unsubState?.();
        unsubEnd?.();
        currentEngine?.cleanup();
        if (engineRef.current === currentEngine) engineRef.current = null;
        setSpReady(false);
        setSpDeviceId(null);
      };
    }

    // PROTOTYPE: inside the iOS shell, Spotify playback goes through the
    // Spotify app (App Remote). No Spotify login with MNTV, so no token gate.
    if (service === "Spotify" && isNativeApp()) {
      const ar = new AppRemotePlaybackEngine({
        onRetryChange: setSpotifyRetryUri,
        onReady: () => {
          setSpReady(true);
          setSpDeviceId(null);
        },
        onSpotifyStateTrack: (track) => setSpotifyStateTrack(track),
        onNotInstalled: () => {
          toast("Get Spotify to listen", { description: "MNTV plays music through the Spotify app." });
          SpotifyRemote.showGetSpotify().catch(() => {});
        },
        onOnDemandUnavailable: () =>
          toast("Opened in Spotify", { description: "Spotify Free can't pick a single song here. Start it in Spotify and MNTV will follow." }),
      });
      const unsubState = ar.onStateChange((state) => {
        setUnavailableItem(!!state.unavailableItem);
        setSpPlaying(state.isPlaying);
        setSpTime(state.currentTime);
        if (state.duration != null) setSpDuration(state.duration);
      });
      engineRef.current = ar;
      ar.init().catch((err) => {
        console.error("[Player] App Remote engine init failed:", err);
        if (engineRef.current === ar) engineRef.current = null;
      });
      return () => {
        unsubState();
        ar.cleanup();
        if (engineRef.current === ar) engineRef.current = null;
        setSpReady(false);
      };
    }

    if (service === "Spotify" && hasSpotifyToken) {
      const sp = new SpotifyPlaybackEngine({
        getOAuthToken: getValidToken,
        onReady: (deviceId) => {
          setSpReady(true);
          setSpDeviceId(deviceId);
        },
        onSpotifyStateTrack: (track) => setSpotifyStateTrack(track),
        onDeviceLost: () => setSpPlaying(false),
      });

      const unsubState = sp.onStateChange((state) => {
        setUnavailableItem(!!state.unavailableItem);
        setSpPlaying(state.isPlaying);
        setSpTime(state.currentTime);
        if (state.duration != null) setSpDuration(state.duration);
      });
      const unsubEnd = sp.onTrackEnd(onWebEnd);

      // Assign ref BEFORE init so the upgrade-to-engine effect can read
      // engineRef.current?.service when spReady flips later.
      engineRef.current = sp;
      sp.init().catch((err) => {
        console.error("[Player] Spotify engine init failed:", err);
        if (engineRef.current === sp) engineRef.current = null;
      });

      return () => {
        unsubState();
        unsubEnd();
        sp.cleanup();
        // Only null the ref if it still points to THIS engine — prevents
        // clobbering a newer engine created by a rapid service switch.
        if (engineRef.current === sp) engineRef.current = null;
        setSpReady(false);
        setSpDeviceId(null);
      };
    }

    // No engine — user hasn't connected a service yet
    return;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getValidToken and getDeveloperToken are useCallback([])-stable; re-including them would churn the effect on every parent re-render and destroy/recreate engines
  }, [service, hasSpotifyToken, hasMusicToken]);

  // ── Engine-init safety net ─────────────────────────────────────────
  // Rarely the engine-init effect above fires before profile+token have
  // both settled (race on initial mount), leaving service+token both true
  // but the Spotify SDK script never loaded. Symptom: "track never started
  // after 4s — retrying play()" logs loop. Guard checks actual SDK state
  // because engineRef.current can be truthy while its internal init()
  // never reached the sdk.scdn.co script append. Pokes the token-changed
  // events which force useSpotifyToken to re-sync hasSpotifyToken and
  // re-run the engine-init effect.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = setTimeout(() => {
      const sdkScriptPresent = !!document.querySelector('script[src*="sdk.scdn.co"]');
      const sdkReady = typeof (window as unknown as { Spotify?: unknown }).Spotify !== "undefined";
      // Only the Spotify path loads that SDK; Apple MusicKit loads its own
      // script via a different URL, so check those independently.
      if (hasSpotifyToken && !sdkScriptPresent && !sdkReady) {
        if (import.meta.env.DEV) console.log("[Player] Engine-init safety-net poking spotify token");
        window.dispatchEvent(new Event("spotify-token-changed"));
      }
      if (hasMusicToken && !(window as unknown as { MusicKit?: unknown }).MusicKit) {
        if (import.meta.env.DEV) console.log("[Player] Engine-init safety-net poking apple token");
        window.dispatchEvent(new Event("apple-music-token-changed"));
      }
    }, 1800);
    return () => clearTimeout(t);
  }, [hasSpotifyToken, hasMusicToken]);

  // ── loadTrack ─────────────────────────────────────────────────────

  const hasAutoPlayedRef = useRef(false);

  const loadTrack = useCallback(({ trackUri }: { trackUri?: string }) => {
    if (trackUri && currentTrackUriRef.current === trackUri) return;

    // Stop the engine immediately so the old track doesn't keep polling
    // or emitting state while the new track's load effect fires later.
    engineRef.current?.stop();
    hasAutoPlayedRef.current = false;

    // Reset UI state
    setSpTime(0);
    setSpDuration(0);
    setSpPlaying(false);

    const engineService = engineRef.current?.service;
    setCurrentTrackUri(trackUri || null);
    setActivePlayer(spReady && trackUri && engineService ? engineService : "none");
  }, [spReady]);

  const { hasPrevious: albumPrevious, step: stepAlbum } = useWebAlbum({
    current: currentTrackUri, service, load: loadTrack, describe: setCurrentTrack, remember: pushTrackHistory,
  });
  useEffect(() => {
    backgroundEnd.current = () => { stepAlbum(1); };
    return () => { backgroundEnd.current = undefined; };
  }, [stepAlbum]);

  /** Adopt a track already reported by the active SDK without restarting it.
   * Apple Music can have the selected song loaded before Listen opens. */
  const syncExternalTrack = useCallback((trackUri: string) => {
    const service = engineRef.current?.service;
    if (!service || service === "none" || getServiceFromUri(trackUri) !== service) return;
    if (service !== "spotify" && !SHARED_STORIES) return;
    setCurrentTrackUri(trackUri);
    currentTrackUriRef.current = trackUri;
    hasAutoPlayedRef.current = true;
    setActivePlayer(service);
    // Update engine's lastUri so end-of-track detection works for
    // externally-synced tracks (e.g. user skipped on Spotify app).
    engineRef.current?.syncUri(trackUri);
  }, []);

  // ── Upgrade to active engine when SDK becomes ready after loadTrack ─
  useEffect(() => {
    const engineService = engineRef.current?.service;
    if (spReady && currentTrackUri && engineService && activePlayer !== engineService) {
      console.log(`[Player] ${engineService} SDK ready — switching`);
      setActivePlayer(engineService);
      hasAutoPlayedRef.current = false;
    }
  }, [spReady, currentTrackUri, activePlayer]);

  // ── Auto-play when engine is active and ready ─────────────────────

  useEffect(() => {
    if (activePlayer !== "none" && spReady && currentTrackUri && !hasAutoPlayedRef.current) {
      hasAutoPlayedRef.current = true;
      engineRef.current?.loadTrack(currentTrackUri);
    }
  }, [activePlayer, spReady, currentTrackUri]);

  // ── Controls ──────────────────────────────────────────────────────

  const play = useCallback(async () => {
    await engineRef.current?.play();
  }, []);

  const pause = useCallback(() => {
    engineRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    if (isExternalListenMode) {
      if (externalTrack) navigate(location.pathname + location.search, { replace: true, state: null });
      return;
    }
    if (activePlayer === "none") {
      const engineService = engineRef.current?.service;
      if (currentTrackUri && spReady && engineService) {
        setActivePlayer(engineService);
        hasAutoPlayedRef.current = false;
      }
      return;
    }
    if (spPlaying) pause(); else play();
  }, [activePlayer, spPlaying, pause, play, currentTrackUri, spReady, isExternalListenMode, externalTrack, location, navigate]);

  const seek = useCallback((seconds: number) => {
    engineRef.current?.seek(seconds);
    setSpTime(seconds);
  }, []);

  const setOnEnded = useCallback((cb: (() => void) | null) => {
    onEndedRef.current = cb;
  }, []);

  const stop = useCallback(() => {
    engineRef.current?.stop();
    setActivePlayer("none");
    setCurrentTrackUri(null);
  }, []);

  // ── Unified state ─────────────────────────────────────────────────

  const value: PlayerContextType = useMemo(() => ({
    isPlaying: spPlaying,
    currentTime: isExternalListenMode ? (externalTrack?.progressMs ?? 0) / 1000 : spTime,
    duration: isExternalListenMode ? (externalTrack?.durationMs ?? 0) / 1000 : spDuration || 0,
    activePlayer,
    spotifyReady: spReady,
    currentTrackUri,
    currentTrack,
    prevTrackRoute,
    externalPlayback: externalTrack,
    isExternalListenMode,
    spotifyStateTrack, unavailableItem, spotifyRetryUri,
    nowPlayingFocused,
    nowPlayingFocusIndex,
    setCurrentTrack,
    setOnEnded,
    pushTrackHistory,
    albumPrevious, stepAlbum,
    popTrackHistory,
    loadTrack,
    syncExternalTrack,
    play,
    pause,
    toggle,
    seek,
    stop,
    getNuggetCache,
    setNuggetCache,
    clearNuggetCache,
    markTrackCompleted,
    isTrackCompleted,
    clearTrackCompleted,
    getTrackListenCount,
    setTrackListenCount,
    getCompanionNuggets,
    appendCompanionNuggets,
    clearCompanionNuggets,
    getCompanionShortId,
    setCompanionShortId,
    addToSessionHistory,
    isInSessionHistory,
    setNowPlayingFocused,
    setNowPlayingFocusIndex,
  }), [
    spPlaying, spTime, spDuration, activePlayer, spReady, currentTrackUri,
    currentTrack, prevTrackRoute, externalTrack, isExternalListenMode, spotifyStateTrack, unavailableItem, spotifyRetryUri, nowPlayingFocused, nowPlayingFocusIndex,
    setCurrentTrack, setOnEnded, pushTrackHistory, popTrackHistory, loadTrack, albumPrevious, stepAlbum,
    syncExternalTrack, play, pause, toggle, seek, stop,
    getNuggetCache, setNuggetCache, clearNuggetCache, markTrackCompleted,
    isTrackCompleted, clearTrackCompleted, getTrackListenCount, setTrackListenCount,
    getCompanionNuggets, appendCompanionNuggets, clearCompanionNuggets,
    getCompanionShortId, setCompanionShortId, addToSessionHistory, isInSessionHistory, setNowPlayingFocused, setNowPlayingFocusIndex,
  ]);

  return (
    <PlayerContext.Provider value={value}>
      {children}
    </PlayerContext.Provider>
  );
}
