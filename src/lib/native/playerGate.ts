import { useSyncExternalStore } from "react";

/**
 * Whether the native floating player may show. It stays closed on the
 * splash, welcome and service-picker screens, so the player never sits
 * on top of "Create account" / "Log in"; the home screen opens it.
 */
let open = false;
const listeners = new Set<() => void>();

export function setPlayerGateOpen(next: boolean) {
  if (open === next) return;
  open = next;
  listeners.forEach((l) => l());
}

export function usePlayerGateOpen() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => open,
  );
}
