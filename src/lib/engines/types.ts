// Service abstraction layer for multi-provider playback (Spotify, Apple Music).
// PlaybackEngine is a plain class interface — not a hook — so implementations
// can be instantiated conditionally without violating React's rules of hooks.

export type ServiceType = "spotify" | "apple-music" | "none";

export interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;   // seconds
  /** A definite ad, episode or uncatalogued song, distinct from a temporary empty player. */
  unavailableItem?: boolean;
  duration?: number;      // seconds — omitted means "keep current value"
}

export interface PlaybackEngine {
  readonly service: ServiceType;
  readonly ready: boolean;
  /** Spotify-only: the Web Playback SDK device ID. Other engines return null. */
  readonly deviceId?: string | null;

  init(): Promise<void>;
  cleanup(): void;

  loadTrack(trackUri: string): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  stop(): void;

  /** Sync internal tracking to match an externally-changed track.
   *  Called when a track change is detected outside our control (e.g. user
   *  skips on their phone via Spotify Connect). Engines that don't support
   *  cross-device detection should treat this as a hint/no-op. */
  syncUri(trackUri: string): void;

  /** Subscribe to playback state changes. Returns unsubscribe function. */
  onStateChange(cb: (state: PlaybackState) => void): () => void;
  /** Subscribe to track-end events. Returns unsubscribe function. */
  onTrackEnd(cb: () => void): () => void;
}
