// PROTOTYPE — PlaybackEngine backed by the Apple Music app on the phone
// (native MusicKit / system player), mirroring AppRemotePlaybackEngine.
//
// Apple Music decides what plays. MNTV asks it to play a song, then follows
// whatever it reports, so a song changed inside Apple Music still gets the
// right stories: Listen's external-track effect navigates on
// onSpotifyStateTrack (named for Spotify, used for both services).
//
// Never pauses the listener's music on its own: stop() is a no-op, and
// Apple Music continues its own queue.
import type { PluginListenerHandle } from "@capacitor/core";
import type { PlaybackEngine, PlaybackState } from "./types";
import type { SpotifyStateTrack } from "./SpotifyPlaybackEngine";
import { AppleMusic, rememberAppleStorefront, type ApplePlayerState } from "@/lib/native/appleMusic";

export interface AppleNativeEngineOptions {
  onReady?: () => void;
  onSpotifyStateTrack?: (track: SpotifyStateTrack) => void;
  /** No Apple Music subscription, or permission not given. */
  onCannotPlay?: (reason: "permission" | "subscription") => void;
  onError?: (message: string) => void;
}

export class AppleNativePlaybackEngine implements PlaybackEngine {
  readonly service = "apple-music" as const;
  readonly deviceId = null;
  private _ready = false;
  private disposed = false;
  private lastUri: string | null = null;
  private state: ApplePlayerState | null = null;
  private stateListeners = new Set<(s: PlaybackState) => void>();
  private handles: PluginListenerHandle[] = [];
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(private opts: AppleNativeEngineOptions) {}

  get ready() { return this._ready; }

  async init(): Promise<void> {
    const handle = await AppleMusic.addListener("playerState", s => {
      if (!this.disposed) this.onNativeState(s);
    });
    if (this.disposed) return handle.remove();
    this.handles.push(handle);
    const status = await AppleMusic.getStatus();
    if (this.disposed) return;
    rememberAppleStorefront(status);
    const snap = status.status === "authorized" ? await AppleMusic.getState() : undefined;
    if (this.disposed) return;
    if (!this.state && snap?.state) this.onNativeState(snap.state);
    this._ready = true;
    this.ticker = setInterval(() => this.emit(), 500);
    this.opts.onReady?.();
  }

  cleanup(): void {
    this.disposed = true;
    this._ready = false;
    this.handles.forEach((h) => h.remove());
    this.handles = [];
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.stateListeners.clear();
  }

  async loadTrack(trackUri: string): Promise<void> {
    this.lastUri = trackUri;
    if (this.state?.uri === trackUri) return;   // already playing: don't restart
    let status = await AppleMusic.getStatus();
    if (this.disposed || this.lastUri !== trackUri) return;
    if (status.status !== "authorized") status = await AppleMusic.authorize();
    if (this.disposed || this.lastUri !== trackUri) return;
    rememberAppleStorefront(status);
    if (status.status !== "authorized") { this.opts.onCannotPlay?.("permission"); return; }
    if (!status.canPlay) { this.opts.onCannotPlay?.("subscription"); return; }
    try {
      await AppleMusic.play({ uri: trackUri });
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err.message : "Apple Music couldn't play this song.");
    }
  }

  async play(): Promise<void> {
    if (!this.state) {
      if (this.lastUri) await this.loadTrack(this.lastUri);
      return;
    }
    if (this.state.isPaused) await AppleMusic.resume().catch(() => {});
  }

  async pause(): Promise<void> { await AppleMusic.pause().catch(() => {}); }

  async seek(seconds: number): Promise<void> {
    await AppleMusic.seek({ positionMs: Math.round(seconds * 1000) }).catch(() => {});
  }

  stop(): void { /* never stop the listener's music */ }

  syncUri(trackUri: string): void { this.lastUri = trackUri; }

  onStateChange(cb: (s: PlaybackState) => void): () => void {
    this.stateListeners.add(cb);
    return () => { this.stateListeners.delete(cb); };
  }

  onTrackEnd(): () => void { return () => {}; }

  private onNativeState(s: ApplePlayerState) {
    const trackChanged = s.uri !== this.state?.uri || (!!s.albumArt && !this.state?.albumArt);
    this.state = s;
    if (s.uri && trackChanged) {
      this.opts.onSpotifyStateTrack?.({
        title: s.title,
        artist: s.artist,
        album: s.album,
        albumArtUrl: s.albumArt ?? "",
        spotifyUri: s.uri,
        spotifyAlbumUri: "",
      });
    }
    this.emit();
  }

  private emit() {
    const s = this.state;
    if (!s) return;
    const elapsed = s.isPaused ? 0 : Math.max(0, Date.now() - s.receivedAt);
    const posMs = Math.min(s.positionMs + elapsed, s.durationMs || Infinity);
    const out: PlaybackState = { isPlaying: !s.isPaused, currentTime: posMs / 1000, duration: s.durationMs / 1000 };
    this.stateListeners.forEach((cb) => cb(out));
  }
}
