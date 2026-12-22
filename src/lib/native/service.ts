import { useSyncExternalStore } from "react";
import { AppleMusic } from "./appleMusic";
import { disconnectSpotifyRemote, isNativeApp } from "./spotifyRemote";

export type NativeService = "Spotify" | "Apple Music";

const KEY = "mntv.musicService";
const CHANGE = "mntv-service-changed";

// WKWebView can lose its storage mid-session. Only remember the listener's
// choices here. Authentication and music permissions still have their own gates.
const SKIP_KEY = "mntv.loginSkipped";
let active: NativeService | null = null;
let guest: boolean | undefined;

export function readChosenService(): NativeService | null {
  if (active) return active;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "Spotify" || saved === "Apple Music") active = saved;
    return active;
  } catch { return null; }
}

export function saveChosenService(service: NativeService) {
  const previous = readChosenService();
  if (previous && previous !== service && isNativeApp()) {
    if (previous === "Apple Music") void AppleMusic.stopOwned().catch(() => {});
    else disconnectSpotifyRemote();
  }
  active = service;
  try { localStorage.setItem(KEY, service); } catch { /* In-memory choice still works. */ }
  window.dispatchEvent(new Event(CHANGE));
}

export function hasSkippedLogin(): boolean {
  if (guest !== undefined) return guest;
  try { guest = sessionStorage.getItem(SKIP_KEY) === "1"; } catch { guest = false; }
  return guest;
}

export function setSkippedLogin(skipped: boolean) {
  guest = skipped;
  try {
    if (skipped) sessionStorage.setItem(SKIP_KEY, "1");
    else sessionStorage.removeItem(SKIP_KEY);
  } catch { /* This choice only lasts until the app closes. */ }
}

function subscribe(sync: () => void) {
  window.addEventListener(CHANGE, sync);
  return () => window.removeEventListener(CHANGE, sync);
}

const inactive = () => () => {};
const noService = () => null;

/** Home, the player and protected screens must agree in the same render. */
export function useChosenService(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : inactive, enabled ? readChosenService : noService);
}
