import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import MusicNerdLogo from "@/components/MusicNerdLogo";
import { useUserProfile } from "@/hooks/useMusicNerdState";
import { useFirstRunReadiness, MAX_WAIT_MS } from "@/hooks/useFirstRunReadiness";
import { sanitizeRedirect } from "@/lib/routeUtils";
import { usePreGenGate } from "@/contexts/PreGenGateContext";

/**
 * Splash shown between sign-in and Browse. Waits for the artist-updates
 * rail (the first thing the user sees on /browse) to be ready before
 * handing off, so Browse never opens with an empty "Your artists,
 * lately" rail. Stories continue loading on Browse via their own
 * per-card state — they're not user-blocking.
 *
 * Visual treatment mirrors `SpotifySyncingOverlay` (the post-OAuth
 * spinner) so the entire onboarding/refresh flow feels cohesive: same
 * aurora background, same logo glow + pulse, same gradient progress
 * bar, same status-message cycling.
 *
 * Guards:
 *   - Landing here without a profile (direct-URL hit, refresh-during-
 *     onboarding) immediately bounces to `/`.
 *   - Skip artist warm-up when there are no artists. With playable songs
 *     wait at most 3s. Otherwise wait for the first update or the ceiling.
 *   - A "Jump in" link appears after 3s for users who don't want to
 *     wait the full warmup.
 */

// Status messages cycle through the wait window. Thresholds are
// PERCEIVED-PROGRESS milestones, not actual task durations — they're
// tuned so the copy advances steadily even when the underlying
// generation is silent (Gemini cold-start can be 0-30s of nothing).
// All values are in ms relative to mount; the final step lands at 35s
// (~78% of MAX_WAIT_MS = 45s) so the copy "Just a moment more" still
// has 10s of runway before the auto-advance fires.
const STATUS_STEPS = [
  { threshold: 0,      label: "Tuning into your top artists" },           // immediate
  { threshold: 3_000,  label: "Pulling in their latest releases" },       // 3s — Spotify call expected back
  { threshold: 10_000, label: "Reading the room — what they've been up to" }, // 10s — Gemini grounding warmup
  { threshold: 22_000, label: "Hand-picking facts worth knowing" },        // 22s — fact generation in flight
  { threshold: 35_000, label: "Just a moment more" },                     // 35s — final stretch before timeout
];

export default function PreparingExperience() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile } = useUserProfile();
  const { preGenAllowed, allowPreGen } = usePreGenGate();
  // useFirstRunReadiness reads artist-updates context state; pre-gen
  // doesn't kick off until the gate opens (StoriesContext +
  // ArtistUpdatesContext hold on it).
  const { ready, skipAvailable } = useFirstRunReadiness();

  // Deep-link support: a user signed in via /connect?redirect=/listen/xxx
  // should land back on that URL after warmup, not /browse. sanitizeRedirect
  // rejects self-references and other onboarding paths so a polluted ?next=
  // can't loop the user (a prior bug had ?next=/preparing trap users
  // forever once ready=true).
  const nextUrl = sanitizeRedirect(searchParams.get("next")) ?? "/browse";

  // Hard guard: somebody hit /preparing with no profile (bookmark,
  // refresh mid-onboarding, etc). Bounce them back to the entry.
  useEffect(() => {
    if (!profile) {
      navigate("/", { replace: true });
    }
  }, [profile, navigate]);

  // A signed-in listener with a profile has finished onboarding, so
  // warm-up may start. New listeners had the gate opened by Connect;
  // this covers returning listeners, whose sign-in lands here directly.
  useEffect(() => {
    if (profile && !preGenAllowed) allowPreGen();
  }, [profile, preGenAllowed, allowPreGen]);

  // Auto-advance once ready AND the gate is open. The gate guard matters
  // because `ready` can fire on stale artist-updates state before the
  // gate opens (the providers no-op pre-gen until then, so they
  // technically never enter "loading", which useFirstRunReadiness reads
  // as "done"). Without it a fresh login would skip the warm-up.
  useEffect(() => {
    // No artist requests will ever complete for an empty account.
    // Once songs are playable, let slow artist news finish on Browse.
    const canPlay = profile?.trackImages?.some(track => track.uri);
    if (profile && preGenAllowed && (ready || !profile.topArtists?.length || (skipAvailable && canPlay))) {
      navigate(nextUrl, { replace: true });
    }
  }, [profile, ready, preGenAllowed, skipAvailable, navigate, nextUrl]);

  // Status-message timer — same pattern as SpotifySyncingOverlay so the
  // copy advances even when the underlying generation is silent
  // (Gemini cold start). Halts once ready so the last label doesn't
  // flicker through during the navigate-out tick.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (ready) return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - start), 200);
    return () => clearInterval(timer);
  }, [ready]);
  const currentStep = STATUS_STEPS.reduce((acc, step) =>
    elapsed >= step.threshold ? step : acc,
  );

  // removed PageTransition wrapper here — its
  // 500ms fade-in/scale-up made the OAuth-return transition feel slow
  // and "weird" (perceived as a loading state rather than a smooth
  // handoff). The aurora gradient and the section's own motion.div
  // still animate in below.
  return (
    <div>
      <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-black px-6">
        {/* Aurora background — slow drift so the screen never feels
            frozen while artist-updates generates. Same gradient stops
            as SpotifySyncingOverlay for visual continuity. */}
        <motion.div
          className="pointer-events-none absolute -inset-40 opacity-60 blur-3xl"
          initial={{ scale: 1, rotate: 0 }}
          animate={{ scale: [1, 1.08, 1], rotate: [0, 8, 0] }}
          transition={{ duration: 10, ease: "easeInOut", repeat: Infinity }}
          style={{
            background:
              "radial-gradient(40% 40% at 30% 30%, rgba(34,197,94,0.25), transparent), radial-gradient(40% 40% at 70% 70%, rgba(236,72,153,0.25), transparent)",
          }}
        />

          <motion.div
            key="warming"
            className="relative z-10 flex w-full max-w-sm flex-col items-center gap-6 text-center"
            initial={{ y: 8, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.div
              animate={{ scale: [1, 1.04, 1] }}
              transition={{ duration: 2.4, ease: "easeInOut", repeat: Infinity }}
            >
              <MusicNerdLogo size={72} glow />
            </motion.div>

            <div className="space-y-1.5">
              <h1 className="text-xl md:text-2xl font-black text-white tracking-tight font-nunito">
                Setting up your music
              </h1>
              <div className="relative h-5 overflow-hidden">
                <AnimatePresence mode="wait">
                  <motion.p
                    key={currentStep.label}
                    initial={{ y: 10, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -10, opacity: 0 }}
                    transition={{ duration: 0.3, ease: "easeOut" }}
                    className="text-sm text-white/70"
                  >
                    {currentStep.label}
                    <span className="inline-block ml-0.5 animate-pulse">…</span>
                  </motion.p>
                </AnimatePresence>
              </div>
            </div>

            {/* Bar pacing matches SpotifySyncingOverlay (4% → 95% over the
                expected wait window). Duration is 45s — same as
                useFirstRunReadiness's MAX_WAIT_MS so the bar never
                overshoots the auto-advance. On success, exit snaps to
                100%. */}
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-green-400 via-emerald-300 to-pink-400"
                initial={{ width: "4%" }}
                animate={{ width: ready ? "100%" : "95%" }}
                transition={{ duration: ready ? 0.3 : MAX_WAIT_MS / 1000, ease: [0.2, 0.6, 0.3, 1] }}
              />
              <motion.div
                className="absolute inset-y-0 w-24 rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)",
                }}
                animate={{ x: ["-20%", "420%"] }}
                transition={{ duration: 1.6, ease: "easeInOut", repeat: Infinity }}
              />
            </div>

            <p className="text-[11px] uppercase tracking-widest text-white/35">
              Stories will keep loading on Browse
            </p>

            {skipAvailable && !ready && (
              <button
                onClick={() => navigate(nextUrl, { replace: true })}
                className="text-xs text-white/40 hover:text-white/70 transition-colors underline underline-offset-4"
              >
                Jump in
              </button>
            )}
          </motion.div>
      </div>
    </div>
  );
}
