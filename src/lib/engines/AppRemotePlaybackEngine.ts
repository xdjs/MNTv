// PROTOTYPE — PlaybackEngine backed by the Spotify app on the phone (App Remote).
//
// Spotify decides what plays. MNTV asks it to play a song, then follows
// whatever Spotify reports, so a song changed inside Spotify (or a Free
// account's shuffle) still gets the right nuggets: Listen's existing
// external-track effect navigates on onSpotifyStateTrack.
//
// Deliberately never pauses the listener's music on its own: stop() is a
// no-op, and track end is Spotify's business (it continues its own queue).
import type { PluginListenerHandle } from "@capacitor/core";
import type { PlaybackEngine, PlaybackState } from "./types";
import { isNativeSong } from "@/lib/native/isNativeSong";
import type { SpotifyStateTrack } from "./SpotifyPlaybackEngine";
import { SpotifyRemote, configureSpotifyRemote, type RemotePlayerState } from "@/lib/native/spotifyRemote";

export interface AppRemoteEngineOptions {
  onReady?: () => void;
  onSpotifyStateTrack?: (track: SpotifyStateTrack | null) => void;
  /** Spotify not installed — show the GET SPOTIFY FREE sheet. */
  onNotInstalled?: () => void;
  /** Free account can't pick a song; we opened it in Spotify instead. */
  onOnDemandUnavailable?: () => void;
}

export class AppRemotePlaybackEngine implements PlaybackEngine {
  readonly service = "spotify" as const;
  readonly deviceId = null;
  private _ready = false;
  private disposed = false;
  private lastUri: string | null = null;
  private state: RemotePlayerState | null = null;
  private stateListeners = new Set<(s: PlaybackState) => void>();
  private handles: PluginListenerHandle[] = [];
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** A play request already sent (possibly an app switch to Spotify still
   *  on screen). Repeats for the same song are dropped until Spotify reports
   *  it, so the listener never sees the "open Spotify" prompt twice. */
  private pending: { uri: string; at: number } | null = null;
  private static readonly PENDING_MS = 30_000;

  constructor(private opts: AppRemoteEngineOptions) {}

  get ready() { return this._ready; }

  async init(): Promise<void> {
    const handle = await SpotifyRemote.addListener("playerState", s => {
      if (!this.disposed) this.onRemoteState(s);
    });
    if (this.disposed) return handle.remove();
    this.handles.push(handle);
    await configureSpotifyRemote();
    if (this.disposed) return;
    const snap = await SpotifyRemote.getState();
    if (this.disposed) return;
    if (!this.state && snap.state) this.onRemoteState(snap.state);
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
    // Already what Spotify is playing (e.g. came in from "Now playing"): don't restart it.
    if (this.state?.uri === trackUri) return;
    if (this.isPending(trackUri)) return;
    this.pending = { uri: trackUri, at: Date.now() };
    try {
      const res = await SpotifyRemote.play({ uri: trackUri });
      if (this.disposed || this.lastUri !== trackUri) return;
      if (res.notInstalled) {
        this.pending = null;
        this.opts.onNotInstalled?.();
      }
    } catch (err) {
      if (this.disposed || this.lastUri !== trackUri) return;
      // Most likely a Free account: Spotify won't play a single song on demand.
      console.warn("[AppRemote] play failed, opening in Spotify:", err);
      this.pending = null;
      this.opts.onOnDemandUnavailable?.();
      await SpotifyRemote.openInSpotify({ uri: trackUri }).catch(() => {});
    }
  }

  async play(): Promise<void> {
    if (this.lastUri && this.isPending(this.lastUri)) return;
    if (!this.state) {
      if (this.lastUri) await this.loadTrack(this.lastUri);
      return;
    }
    if (this.state.isPaused) await SpotifyRemote.resume().catch(() => {});
  }

  async pause(): Promise<void> {
    await SpotifyRemote.pause().catch(() => {});
  }

  async seek(seconds: number): Promise<void> {
    await SpotifyRemote.seek({ positionMs: Math.round(seconds * 1000) }).catch(() => {});
  }

  stop(): void { /* never stop the listener's music */ }

  syncUri(trackUri: string): void { this.lastUri = trackUri; }

  onStateChange(cb: (s: PlaybackState) => void): () => void {
    this.stateListeners.add(cb);
    return () => { this.stateListeners.delete(cb); };
  }

  onTrackEnd(): () => void {
    // Spotify continues its own queue; Listen follows via onSpotifyStateTrack.
    return () => {};
  }

  private isPending(uri: string): boolean {
    return !!this.pending && this.pending.uri === uri
      && Date.now() - this.pending.at < AppRemotePlaybackEngine.PENDING_MS;
  }

  private onRemoteState(s: RemotePlayerState) {
    const previous = this.state;
    this.state = s;
    // Keep the report so a late initial snapshot cannot reattach the old song.
    if (!isNativeSong(s)) {
      this.opts.onSpotifyStateTrack?.(null);
      this.stateListeners.forEach(cb => cb({ isPlaying: false, currentTime: 0, duration: 0,
        unavailableItem: !!(s.isAd || s.isEpisode || s.uri) }));
      return;
    }
    if (this.pending && s.uri === this.pending.uri) this.pending = null;
    if (!previous || !isNativeSong(previous) || previous.uri !== s.uri ||
        previous.artistUri !== s.artistUri || (s.albumArt && !previous.albumArt)) {
      this.opts.onSpotifyStateTrack?.({
        title: s.title,
        artist: s.artist,
        appRemoteArtistUri: s.artistUri,
        album: s.album,
        albumArtUrl: s.albumArt ?? "",
        spotifyUri: s.uri,
        spotifyAlbumUri: s.albumUri,
      });
    }
    this.emit();
  }

  /** Spotify only reports position on change; extrapolate between reports. */
  private emit() {
    const s = this.state;
    if (!s || !isNativeSong(s)) return;
    const elapsed = s.isPaused ? 0 : Math.max(0, Date.now() - s.receivedAt);
    const posMs = Math.min(s.positionMs + elapsed, s.durationMs || Infinity);
    const out: PlaybackState = {
      isPlaying: !s.isPaused,
      currentTime: posMs / 1000,
      duration: s.durationMs / 1000,
    };
    this.stateListeners.forEach((cb) => cb(out));
  }
}
