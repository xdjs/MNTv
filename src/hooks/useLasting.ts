import { useEffect, useState } from "react";

/**
 * True once `value` has stayed true for `ms`, and false the moment it stops. For a state that
 * blinks on in passing (a player with no song between two songs) and should only be shown when
 * it lasts.
 */
export function useLasting(value: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    if (!value) {
      setLasted(false);
      return;
    }
    const timer = setTimeout(() => setLasted(true), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value && lasted;
}
