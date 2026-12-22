// JS side of the native Apple Music bridge (iOS shell only).
// Native code: native/capacitor-spotify-remote/ios/Sources/SpotifyRemotePlugin/AppleMusicPlugin.swift
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { RemoteContentSection } from "./spotifyRemote";
import type { AppleFollow } from "./applePlayFollow";

export type AppleMusicAuthStatus = "authorized" | "denied" | "restricted" | "notDetermined" | "unknown";

export interface AppleMusicStatus {
  status: AppleMusicAuthStatus;
  /** Has an Apple Music subscription (can play the catalog). */
  canPlay: boolean;
  /** Storefront country code, lowercase (e.g. "us"). */
  storefront?: string;
}

export interface ApplePlayerState {
  id: string;
  /** apple:song:<id>, or "" for a song that isn't in the catalog. */
  uri: string;
  title: string;
  artist: string;
  album: string;
  albumArt?: string;
  durationMs: number;
  positionMs: number;
  isPaused: boolean;
  /** ms epoch when the native side read this state (for position extrapolation). */
  receivedAt: number;
}

interface AppleMusicPlugin {
  getStatus(): Promise<AppleMusicStatus>;
  authorize(): Promise<AppleMusicStatus>;
  /** `then`: what follows a song picked on its own (see applePlayFollow). `album`: the album it was picked from. */
  play(o: { uri: string; then?: AppleFollow; album?: string }): Promise<void>;
  /** Leave the Music app untouched when switching services. */
  stopOwned(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  skipNext(): Promise<void>;
  skipPrevious(): Promise<void>;
  seek(o: { positionMs: number }): Promise<void>;
  getState(): Promise<{ status: AppleMusicAuthStatus; state?: ApplePlayerState }>;
  /** "Recently played" and Apple's picks. Falls back to playable songs from this device's library. */
  getRecommended(): Promise<{ sections: RemoteContentSection[]; errors?: string[] }>;
  addListener(event: "playerState", cb: (s: ApplePlayerState) => void): Promise<PluginListenerHandle>;
}

export const AppleMusic = registerPlugin<AppleMusicPlugin>("AppleMusic");

const STOREFRONT_KEY = "mntv.appleStorefront";

/** Remember the storefront so catalog search uses the listener's region. */
export function rememberAppleStorefront(status: AppleMusicStatus) {
  if (status.storefront && status.storefront.length === 2) localStorage.setItem(STOREFRONT_KEY, status.storefront);
}

export function nativeAppleStorefront(): string | null {
  try { return localStorage.getItem(STOREFRONT_KEY); } catch { return null; }
}
