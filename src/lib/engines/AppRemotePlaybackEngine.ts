import { remoteClock } from "./remoteClock";
import { watchSpotifyRemote } from "@/lib/native/watchSpotifyRemote";
import type { PlaybackEngine, PlaybackState } from "./types";
import type { SpotifyStateTrack } from "./SpotifyPlaybackEngine";
import { SpotifyRemote } from "@/lib/native/spotifyRemote";

export interface AppRemoteEngineOptions {
  onReady?: () => void;
  onSpotifyStateTrack?: (track: SpotifyStateTrack | null) => void;
  onNotInstalled?: () => void;
  onOnDemandUnavailable?: () => void;
}

export class AppRemotePlaybackEngine implements PlaybackEngine {
  readonly service = "spotify" as const;
  readonly deviceId = null;
  ready = false;
  private disposed = false;
  private lastUri: string | null = null;
  private stateListeners = new Set<(s: PlaybackState) => void>();
  private watch?: ReturnType<typeof watchSpotifyRemote>;
  private clock = remoteClock(s => this.stateListeners.forEach(cb => cb(s)), track => this.opts.onSpotifyStateTrack?.(track));
  private ticker: ReturnType<typeof setInterval> | null = null;
  // One prompt per handoff. A reported failure releases it immediately.
  private pending: { uri: string; at: number } | null = null;

  constructor(private opts: AppRemoteEngineOptions) {}

  async init(): Promise<void> {
    this.watch = watchSpotifyRemote({
      state: s => {
        this.clock.update(s);
        if (this.clock.song?.uri === this.pending?.uri) this.pending = null;
      },
      connection: status => {
        if (status === "failed" || status === "authFailed") this.pending = null;
        if (status !== "connected") this.clock.update(null);
      },
    });
    await this.watch.ready;
    if (this.disposed) return;
    this.ready = true;
    this.ticker = setInterval(this.clock.tick, 500);
    this.opts.onReady?.();
  }

  cleanup(): void {
    this.disposed = true;
    this.ready = false;
    this.watch?.stop();
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.stateListeners.clear();
  }

  async loadTrack(trackUri: string): Promise<void> {
    this.lastUri = trackUri;
    if (this.clock.song?.uri === trackUri || this.isPending(trackUri)) return;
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
      console.warn("[AppRemote] play failed, opening in Spotify:", err);
      this.pending = null;
      this.opts.onOnDemandUnavailable?.();
      await SpotifyRemote.openInSpotify({ uri: trackUri }).catch(() => {});
    }
  }

  async play(): Promise<void> {
    if (this.lastUri && this.isPending(this.lastUri)) return;
    if (!this.clock.song) return this.lastUri ? this.loadTrack(this.lastUri) : undefined;
    if (this.clock.song.isPaused) await SpotifyRemote.resume().catch(() => {});
  }

  async pause(): Promise<void> { await SpotifyRemote.pause().catch(() => {}); }
  async seek(seconds: number): Promise<void> {
    await SpotifyRemote.seek({ positionMs: Math.round(seconds * 1000) }).catch(() => {});
  }

  stop(): void { /* Spotify owns the queue. */ }
  syncUri(trackUri: string): void { this.lastUri = trackUri; }

  onStateChange(cb: (s: PlaybackState) => void): () => void {
    this.stateListeners.add(cb);
    return () => { this.stateListeners.delete(cb); };
  }

  onTrackEnd(): () => void { return () => {}; }
  private isPending(uri: string): boolean {
    return this.pending?.uri === uri && Date.now() - this.pending.at < 30_000;
  }
}
