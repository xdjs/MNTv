import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { ensureSupabaseSession } from "@/lib/ensureSupabaseSession";

/** Wait for AuthProvider to observe the session that ProtectedRoute will use. */
export function useNativeSession(enabled: boolean) {
  const { session, loading } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!enabled || loading || session) return;
    let current = true;
    ensureSupabaseSession().catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [enabled, loading, session, attempt]);

  return { ready: !!session && !loading, failed, retry: () => setAttempt(n => n + 1) };
}
