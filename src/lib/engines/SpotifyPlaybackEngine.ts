// Spotify Web Playback SDK engine — extracted from PlayerContext.tsx.
// Implements PlaybackEngine so PlayerContext can swap between providers.

import type { PlaybackEngine, PlaybackState } from "./types";

// ── SDK singleton loader ─────────────────────────────────────────────

let sdkLoading = false;
let sdkReady = false;
const sdkReadyCallbacks: (() => void)[] = [];

/** Reset module-level SDK state — only for tests. Without this, sdkReady
 *  stays true after the first test and subsequent init() calls skip the
 *  SDK load entirely. */
export function _resetSdkStateForTests(): void {
  sdkLoading = false;
  sdkReady = false;
  sdkReadyCallbacks.length = 0;
}

function loadSpotifySDK(): Promise<void> {
  if (sdkReady) return Promise.resolve();
  return new Promise((resolve) => {
    sdkReadyCallbacks.push(resolve);
    if (sdkLoading) return;
    sdkLoading = true;
    window.onSpotifyWebPlaybackSDKReady = () => {
      sdkReady = true;
      sdkReadyCallbacks.forEach((cb) => cb());
      sdkReadyCallbacks.length = 0;
    };
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    document.head.appendChild(script);
  });
}

// ── Track info reported by the Spotify SDK ───────────────────────────

// Intentionally uses spotifyUri (not trackUri) — this is the SDK's native
// Spotify URI format (spotify:track:xxxxx). It equals the service-agnostic
// trackUri for Spotify tracks but is named distinctly because this type is
// only populated from the Spotify SDK's player_state_changed event.
export interface SpotifyStateTrack {
  title: string;
  artist: string;
  album: string;
  albumArtUrl: string;
  spotifyUri: string;
  spotifyAlbumUri: string;
  artistUri?: string;
  artistNames?: string[];
  /** App Remote exposes only the primary credit, even on collaborations. */
  appRemoteArtistUri?: string;
}

// ── Engine ────────────────────────────────────────────────────────────

export interface SpotifyPlaybackEngineOptions {
  getOAuthToken: () => Promise<string | null>;
  /** Called when the SDK is ready with the device ID. */
  onReady?: (deviceId: string) => void;
  /** Called when the SDK reports a new current track (player_state_changed). */
  onSpotifyStateTrack?: (track: SpotifyStateTrack | null) => void;
  /** Called when another Spotify device takes over playback. */
  onDeviceLost?: () => void;
}

export class SpotifyPlaybackEngine implements PlaybackEngine {
  readonly service = "spotify" as const;

  private player: Spotify.Player | null = null;
  private _ready = false;
  private _deviceId: string | null = null;
  private cancelled = false;

  // Internal tracking refs
  private pollInterval: number | null = null;
  private lastUri: string | null = null;
  private selection = 0;
  private hasPlayed = false;
  private hasAutoPlayed = false;
  private _isPlaying = false;  // current playing state (not "has ever played")
  private maxPosition = 0;        // ms — highest position reached
  private lastPosition = 0;       // ms — for resume after device loss
  private deviceLost = false;
  private reTransferring = false;
  // True once a user gesture has called activateElement(). If this happens
  // before `player` exists (common race — user taps a tile before SDK
  // finishes connect()), we set the flag and fire activateElement again
  // inside the "ready" event handler. Without that second call, the
  // iframe audio stays silenced under Chrome's autoplay policy.
  private gestureArmed = false;
  private activated = false;

  // Subscribers
  private stateListeners: Set<(s: PlaybackState) => void> = new Set();
  private endListeners: Set<() => void> = new Set();

  private getOAuthToken: () => Promise<string | null>;
  private onSpotifyStateTrackCb?: (track: SpotifyStateTrack | null) => void;
  private onReadyCb?: (deviceId: string) => void;
  private onDeviceLostCb?: () => void;

  constructor(opts: SpotifyPlaybackEngineOptions) {
    this.getOAuthToken = opts.getOAuthToken;
    this.onReadyCb = opts.onReady;
    this.onSpotifyStateTrackCb = opts.onSpotifyStateTrack;
    this.onDeviceLostCb = opts.onDeviceLost;
  }

  get ready() { return this._ready; }
  get deviceId() { return this._deviceId; }

  // ── Lifecycle ────────────────────────────────────────────────────────

  async init(): Promise<void> {
    await loadSpotifySDK();
    if (this.cancelled) return;

    const player = new Spotify.Player({
      name: "MusicNerd TV",
      getOAuthToken: async (cb) => {
        const t = await this.getOAuthToken();
        if (t) cb(t);
      },
      volume: 0.8,
    });

    player.addListener("ready", ({ device_id }) => {
      if (this.cancelled) return;
      this._deviceId = device_id;
      this._ready = true;
      this.onReadyCb?.(device_id);
      // If a click/touch called activateElement() before `player` existed,
      // re-issue it now that the iframe is attached. Browsers accept this
      // because the page-level sticky-activation from the original gesture
      // still applies to the same document.
      if (this.gestureArmed && !this.activated) this.tryActivate();
      // Auto-play pending URI that was stored before the SDK was ready
      if (this.lastUri && !this.hasAutoPlayed) {
        this.autoPlay(this.lastUri);
      }
    });

    player.addListener("not_ready", () => {
      if (!this.cancelled) this._ready = false;
    });

    player.addListener("player_state_changed", (state) => this.handleStateChange(state));

    player.addListener("initialization_error", ({ message }) =>
      console.error("[Spotify] Init error:", message));
    player.addListener("authentication_error", ({ message }) =>
      console.error("[Spotify] Auth error:", message));
    player.addListener("account_error", ({ message }) =>
      console.error("[Spotify] Account error:", message));

    await player.connect();
    this.player = player;
  }

  cleanup(): void {
    this.cancelled = true;
    this.stopPolling();
    if (this.player) {
      this.player.disconnect();
      this.player = null;
    }
  }

  /**
   * Unlock browser audio output for the Spotify SDK's internal iframe.
   * Call this from a click / touchend handler (capture phase). If the SDK
   * hasn't finished `connect()` yet we remember the gesture and re-issue
   * activation inside the "ready" event — Chrome's sticky-activation is
   * page-scoped, so the document still counts as activated by the time
   * the iframe attaches, a few hundred ms later.
   *
   * Idempotent.
   */
  activateElement(): void {
    this.gestureArmed = true;
    this.tryActivate();
  }

  private tryActivate(): void {
    if (this.activated) return;
    if (!this.player) return;
    const activate = (this.player as unknown as { activateElement?: () => Promise<void> | void })
      .activateElement;
    if (typeof activate !== "function") return;
    try {
      const maybe = activate.call(this.player);
      this.activated = true;
      if (maybe && typeof (maybe as Promise<void>).catch === "function") {
        (maybe as Promise<void>).catch(() => {
          // Rejection = gesture expired before SDK accepted it. Allow
          // the next gesture to re-arm a fresh activation attempt.
          this.activated = false;
        });
      }
    } catch {
      this.activated = false;
    }
  }

  // ── Playback control ────────────────────────────────────────────────

  async loadTrack(trackUri: string): Promise<void> {
    // Don't reload if already playing this exact URI
    if (this.lastUri === trackUri) return;

    // Reset state
    ++this.selection;
    this.lastUri = null;
    this.hasPlayed = false;
    this.hasAutoPlayed = false;
    this._isPlaying = false;
    this.maxPosition = 0;
    this.lastPosition = 0;
    this.player?.pause();
    this.stopPolling();

    this.emitState({ isPlaying: false, currentTime: 0, duration: 0 });

    if (!trackUri) return;

    // If ready, auto-play immediately; otherwise store the URI and
    // auto-play when onReady fires (see the "ready" listener in init()).
    if (this._ready && this._deviceId) {
      await this.autoPlay(trackUri);
    } else {
      this.lastUri = trackUri;
    }
  }

  async play(): Promise<void> {
    // Re-transfer if another device stole playback
    if (this.deviceLost && this._deviceId && this.lastUri) {
      if (this.reTransferring) return;
      this.reTransferring = true;
      const selection = this.selection;
      try {
        const token = await this.getOAuthToken();
        if (token && selection === this.selection && !this.cancelled) {
          console.log("[Player] Re-transferring playback back to MusicNerd TV device");
          const res = await fetch(
            `https://api.spotify.com/v1/me/player/play?device_id=${this._deviceId}`,
            {
              method: "PUT",
              headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
              body: JSON.stringify({
                uris: [this.lastUri],
                position_ms: Math.max(0, this.lastPosition),
              }),
            }
          );
          if (res.ok) {
            this.deviceLost = false;
          } else {
            console.error(`[Player] Re-transfer failed (${res.status}):`, await res.text().catch(() => ""));
          }
        }
      } finally {
        this.reTransferring = false;
      }
      return;
    }
    this.player?.resume();
  }

  async pause(): Promise<void> {
    // Fire-and-forget: actual state update comes via player_state_changed.
    // Awaiting the SDK promise adds latency without meaningful benefit.
    this.player?.pause();
  }

  /** Sync internal tracking to match an externally-changed track.
   *  Unlike loadTrack, this does NOT pause or restart playback. */
  syncUri(trackUri: string): void {
    ++this.selection;
    this.lastUri = trackUri;
    this.hasPlayed = true;
    this.hasAutoPlayed = true;
    this._isPlaying = true;
    // Inherit the last known position so end-of-track detection
    // (maxPosition > 5000) isn't blind for the first few seconds.
    this.maxPosition = this.lastPosition;
  }

  async seek(seconds: number): Promise<void> {
    this.player?.seek(seconds * 1000);
    // Update lastPosition so play() re-transfer after device loss
    // resumes at the new seek position, not the pre-seek one.
    this.lastPosition = seconds * 1000;
    // Optimistically update time — omit duration so subscribers keep current value
    this.emitState({ isPlaying: this._isPlaying, currentTime: seconds });
  }

  stop(): void {
    ++this.selection;
    this.lastUri = null;
    this.hasPlayed = false;
    this.player?.pause();
    this.stopPolling();
  }

  // ── Subscriptions ───────────────────────────────────────────────────

  onStateChange(cb: (s: PlaybackState) => void): () => void {
    this.stateListeners.add(cb);
    return () => { this.stateListeners.delete(cb); };
  }

  onTrackEnd(cb: () => void): () => void {
    this.endListeners.add(cb);
    return () => { this.endListeners.delete(cb); };
  }

  // ── Internals ───────────────────────────────────────────────────────

  private emitState(state: PlaybackState) {
    for (const cb of this.stateListeners) cb(state);
  }

  private async autoPlay(uri: string): Promise<void> {
    if (this.hasAutoPlayed) return;
    this.hasAutoPlayed = true;
    this.lastUri = uri;
    const selection = this.selection;
    const token = await this.getOAuthToken();
    if (this.cancelled || selection !== this.selection || !token || !this._deviceId) return;

    const res = await fetch(
      `https://api.spotify.com/v1/me/player/play?device_id=${this._deviceId}`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ uris: [uri] }),
      }
    );
    if (!res.ok) {
      console.error(`[Player] Spotify play failed (${res.status}):`, await res.text().catch(() => ""), "URI:", uri);
    }
  }

  private handleStateChange(state: Spotify.WebPlaybackState | null): void {
    if (this.cancelled) return;

    if (!state) {
      // Another device took over
      this.deviceLost = true;
      this.stopPolling();
      // Preserve last known position so the progress bar doesn't snap to 0.
      // Omit duration so subscribers keep the current value.
      this.emitState({ isPlaying: false, currentTime: this.lastPosition / 1000 });
      this.onDeviceLostCb?.();
      console.log("[Player] Device lost — playback transferred to another device");
      return;
    }

    this.deviceLost = false;
    const ct = state.track_window?.current_track;
    if (!/^spotify:track:[a-zA-Z0-9]+$/.test(ct?.uri ?? "")) {
      this.stopPolling();
      this.hasPlayed = false;
      this.maxPosition = 0;
      this.onSpotifyStateTrackCb?.(null);
      this.emitState({ isPlaying: false, currentTime: 0, duration: 0, unavailableItem: true });
      return;
    }
    const currentTime = state.position / 1000;
    const duration = state.duration / 1000;
    const isPlaying = !state.paused;
    this._isPlaying = isPlaying;
    this.lastPosition = state.position;

    this.emitState({ isPlaying, currentTime, duration });

    if (isPlaying) {
      this.hasPlayed = true;
      this.maxPosition = Math.max(this.maxPosition, state.position);
      this.startPolling();
    } else {
      this.stopPolling();
    }

    // Report SDK track info
    if (ct?.uri) {
      this.onSpotifyStateTrackCb?.({
        title: ct.name || "",
        artist: ct.artists?.map((a: { name: string }) => a.name).join(", ") || "",
        album: ct.album?.name || "",
        albumArtUrl: ct.album?.images?.[0]?.url || "",
        spotifyUri: ct.uri,
        artistNames: ct.artists?.map(a => a.name),
        artistUri: ct.artists?.length === 1 ? ct.artists[0].uri : undefined,
        spotifyAlbumUri: ct.album?.uri || "",
      });
    }

    // End-of-track detection
    if (state.paused && state.position === 0 && ct?.uri === this.lastUri
        && this.hasPlayed && this.maxPosition > 5000) {
      this.lastUri = null;
      this.hasPlayed = false;
      for (const cb of this.endListeners) cb();
    }
  }

  private startPolling(): void {
    if (this.pollInterval) return;
    this.pollInterval = window.setInterval(async () => {
      const selection = this.selection;
      const s = await this.player?.getCurrentState();
      if (!s || !this.pollInterval || selection !== this.selection || s.track_window?.current_track?.uri !== this.lastUri) return;
      this.lastPosition = s.position;
      this.emitState({
        isPlaying: !s.paused,
        currentTime: s.position / 1000,
        duration: s.duration / 1000,
      });
    }, 250);
  }

  private stopPolling(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }
}
