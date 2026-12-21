import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import MusicNerdLogo from "@/components/MusicNerdLogo";

export type RailStatus = "loading" | "ready" | "empty";

const MAX_WAIT_MS = 45_000;
const NO_MUSIC_MS = 8_000;
const SKIP_AFTER_MS = 3_000;
// Perceived progress, word for word as on the web splash: the copy keeps moving while
// research is quiet.
const STEPS = [
  { at: 0, label: "Tuning into your top artists" },
  { at: 3_000, label: "Pulling in their latest releases" },
  { at: 10_000, label: "Reading the room — what they've been up to" },
  { at: 22_000, label: "Hand-picking facts worth knowing" },
  { at: 35_000, label: "Just a moment more" },
];

/**
 * The splash between opening the app and the home screen, as on web: it
 * holds until the first artist on "Your artists, lately" is ready, the rail
 * turns out empty, or 45 seconds pass. "Jump in" appears after 3 seconds.
 */
export default function NativePreparing({ status, onDone }: { status?: RailStatus; onDone: () => void }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - start), 200);
    return () => clearInterval(timer);
  }, []);
  // Nothing from the music app to prepare from: don't hold the listener for it.
  const over = status === "ready" || status === "empty" || elapsed >= MAX_WAIT_MS ||
    (!status && elapsed >= NO_MUSIC_MS);
  useEffect(() => { if (over) onDone(); }, [over, onDone]);

  const step = STEPS.reduce((current, next) => (elapsed >= next.at ? next : current));
  // The look is the web splash's (`PreparingExperience`): aurora, glowing logo, gradient bar.
  return (
    <motion.div aria-live="polite" data-testid="preparing"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center overflow-hidden bg-black px-6 text-white"
      exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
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
        className="relative z-10 flex w-full max-w-sm flex-col items-center gap-6 text-center"
        initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
        <motion.div animate={{ scale: [1, 1.04, 1] }} transition={{ duration: 2.4, ease: "easeInOut", repeat: Infinity }}>
          <MusicNerdLogo size={72} glow />
        </motion.div>
        <div className="space-y-1.5">
          <h1 className="font-nunito text-xl font-black tracking-tight text-white">Setting up your music</h1>
          <div className="relative h-5 overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.p key={step.label} className="text-sm text-white/70"
                initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }}
                transition={{ duration: 0.3, ease: "easeOut" }}>
                {step.label}<span className="ml-0.5 inline-block animate-pulse">…</span>
              </motion.p>
            </AnimatePresence>
          </div>
        </div>
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <motion.div
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-green-400 via-emerald-300 to-pink-400"
            initial={{ width: "4%" }} animate={{ width: "95%" }}
            transition={{ duration: MAX_WAIT_MS / 1000, ease: [0.2, 0.6, 0.3, 1] }} />
          <motion.div className="absolute inset-y-0 w-24 rounded-full"
            style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)" }}
            animate={{ x: ["-20%", "420%"] }} transition={{ duration: 1.6, ease: "easeInOut", repeat: Infinity }} />
        </div>
        <p className="text-[11px] uppercase tracking-widest text-white/35">Stories will keep loading on home</p>
        {elapsed >= SKIP_AFTER_MS && (
          <button onClick={onDone} className="text-xs text-white/40 underline underline-offset-4">Jump in</button>
        )}
      </motion.div>
    </motion.div>
  );
}
