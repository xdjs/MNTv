// PROTOTYPE — JS side of the Spotify App Remote bridge (iOS shell only).
// Native code: native/capacitor-spotify-remote.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface RemotePlayerState {
  uri: string;
  title: string;
  artist: string;
  artistUri?: string;
  album: string;
  albumUri: string;
  albumArt?: string;
  durationMs: number;
  positionMs: number;
  isPaused: boolean;
  isAd: boolean;
  isEpisode: boolean;
  contextTitle: string;
  canSeek: boolean;
  canSkipNext: boolean;
  /** ms epoch when the native side received this state (for position extrapolation). */
  receivedAt: number;
}

export interface ConnectionEvent {
  status: "connected" | "failed" | "disconnected" | "authFailed";
  detail?: string;
}

/** One item from Spotify's own recommended sections (track, album, playlist...). */
export interface RemoteContentItem {
  title: string;
  subtitle: string;
  uri: string;
  playable: boolean;
  container: boolean;
  image?: string;
}
export interface RemoteContentSection {
  title: string;
  uri: string;
  items: RemoteContentItem[];
}

interface SpotifyRemotePlugin {
  configure(o: { clientId: string; redirectUri: string }): Promise<{ hasToken: boolean; installed: boolean }>;
  isSpotifyInstalled(): Promise<{ installed: boolean }>;
  play(o: { uri: string }): Promise<{ switchedApp: boolean; notInstalled?: boolean }>;
  pause(): Promise<void>;
  resume(): Promise<{ switchedApp?: boolean } | void>;
  skipNext(): Promise<void>;
  skipPrevious(): Promise<void>;
  seek(o: { positionMs: number }): Promise<void>;
  getTrackCredit(o: { uri: string }): Promise<unknown>;
  getState(): Promise<{ connected: boolean; installed: boolean; state?: RemotePlayerState; canPlayOnDemand?: boolean }>;
  openInSpotify(o: { uri: string }): Promise<{ opened: boolean }>;
  showGetSpotify(): Promise<void>;
  disconnect(): Promise<void>;
  /** Spotify's recommended sections for this listener. Needs a live connection. */
  getRecommended(): Promise<{ sections: RemoteContentSection[] }>;
  addListener(event: "playerState", cb: (s: RemotePlayerState) => void): Promise<PluginListenerHandle>;
  addListener(event: "connection", cb: (e: ConnectionEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: "capabilities", cb: (c: { canPlayOnDemand: boolean }) => void): Promise<PluginListenerHandle>;
}

export const SpotifyRemote = registerPlugin<SpotifyRemotePlugin>("SpotifyRemote");

/** True inside the iOS shell. The web app keeps its existing behavior everywhere else. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

// Prototype Spotify app ("MNTV iOS Prototype", Personal tier). Client IDs are
// public identifiers, not secrets.
export const SPOTIFY_REMOTE_CLIENT_ID =
  import.meta.env.VITE_SPOTIFY_REMOTE_CLIENT_ID || "d8acf7f5a54843869030b84f1403d830";
export const SPOTIFY_REMOTE_REDIRECT = "mntv-proto://spotify-callback";

let configured: Promise<{ hasToken: boolean; installed: boolean }> | null = null;
export function configureSpotifyRemote() {
  configured ??= SpotifyRemote.configure({
    clientId: SPOTIFY_REMOTE_CLIENT_ID,
    redirectUri: SPOTIFY_REMOTE_REDIRECT,
  });
  return configured;
}

/** Disconnect App Remote when leaving Spotify. Playback in Spotify is independent. */
export function disconnectSpotifyRemote() {
  configured = null;
  void SpotifyRemote.disconnect().catch(() => {});
}
