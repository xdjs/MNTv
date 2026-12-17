// MusicNerd (Privy) login state, kept apart from the Privy SDK so code
// shared with the web build (useBookmarks) can read it without loading
// Privy. The iOS shell's PrivyBridge (privyAuth.tsx) writes it.
import { useSyncExternalStore } from "react";

export interface PrivyAuthState {
  ready: boolean;
  authenticated: boolean;
  email: string | null;
  login: () => void;
  logout: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
}

const noop = () => {};
let state: PrivyAuthState = {
  ready: false,
  authenticated: false,
  email: null,
  login: noop,
  logout: async () => {},
  getAccessToken: async () => null,
};
const listeners = new Set<() => void>();

export function setPrivyAuth(next: PrivyAuthState) {
  state = next;
  listeners.forEach((l) => l());
}

export function usePrivyAuth(): PrivyAuthState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => state,
  );
}

/** Snapshot for non-React callers. */
export const getPrivyAuth = () => state;
