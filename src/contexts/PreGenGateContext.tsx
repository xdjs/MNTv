import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Per-session "pre-generation may start" flag.
 *
 * Stories pre-gen and the artist-updates fan-out are expensive Gemini
 * calls. They stay off until the listener has finished signing in this
 * session: Connect opens the gate when onboarding saves the profile, and
 * /preparing opens it for a returning listener. A profile left in
 * localStorage by an earlier session therefore doesn't start warm-up
 * while the listener is still on the sign-in screens.
 *
 * Backed by sessionStorage so the flag clears when the tab closes, and
 * `signInWithSpotify` / `useSignOut` clear it explicitly.
 */

// Exported so external clean-up paths (useSignOut, Connect's OAuth
// reset) can clear the flag without re-declaring the literal.
export const PREGEN_GATE_STORAGE_KEY = "musicnerd_pregen_gate_open";
export const PREGEN_GATE_EVENT = "musicnerd:pregen-gate-changed";

interface PreGenGateContextValue {
  preGenAllowed: boolean;
  allowPreGen: () => void;
}

const PreGenGateContext = createContext<PreGenGateContextValue>({
  preGenAllowed: false,
  allowPreGen: () => {},
});

function readSessionFlag(): boolean {
  try {
    return sessionStorage.getItem(PREGEN_GATE_STORAGE_KEY) === "1";
  } catch {
    // Storage disabled — the gate stays closed until allowPreGen runs.
    return false;
  }
}

export function PreGenGateProvider({ children }: { children: ReactNode }) {
  const [preGenAllowed, setPreGenAllowed] = useState<boolean>(() => readSessionFlag());

  // Sync flag for late-mounting consumers and external clears via a custom
  // event. sessionStorage doesn't fire `storage` events for same-document
  // writes, so we dispatch our own.
  useEffect(() => {
    function onGateEvent() {
      setPreGenAllowed(readSessionFlag());
    }
    window.addEventListener(PREGEN_GATE_EVENT, onGateEvent);
    return () => window.removeEventListener(PREGEN_GATE_EVENT, onGateEvent);
  }, []);

  const allowPreGen = useCallback(() => {
    try {
      sessionStorage.setItem(PREGEN_GATE_STORAGE_KEY, "1");
    } catch {
      // Storage disabled — fall through; in-memory state still flips.
    }
    setPreGenAllowed(true);
    window.dispatchEvent(new Event(PREGEN_GATE_EVENT));
  }, []);

  return (
    <PreGenGateContext.Provider value={{ preGenAllowed, allowPreGen }}>
      {children}
    </PreGenGateContext.Provider>
  );
}

export function usePreGenGate(): PreGenGateContextValue {
  return useContext(PreGenGateContext);
}
