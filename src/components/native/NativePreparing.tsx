import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import logo from "@/assets/musicnerd-logo.png";

export type RailStatus = "loading" | "ready" | "empty";

const MAX_WAIT_MS = 45_000;
const NO_MUSIC_MS = 8_000;
const SKIP_AFTER_MS = 3_000;
// Perceived progress, as on the web splash: the copy keeps moving while research is quiet.
const STEPS = [
  { at: 0, label: "Tuning into your artists" },
  { at: 3_000, label: "Pulling in their latest releases" },
  { at: 10_000, label: "Finding the stories behind them" },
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
  return (
    <motion.div aria-live="polite" data-testid="preparing"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black px-8 text-white"
      exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
      <motion.img src={logo} alt="" className="h-20 w-20 rounded-full"
        animate={{ scale: [1, 1.06, 1] }} transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }} />
      <p className="mt-8 text-center text-[17px] font-semibold">{step.label}</p>
      <div className="mt-5 h-1 w-48 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-primary transition-[width] duration-200 ease-linear"
          style={{ width: `${Math.min(96, 8 + (elapsed / MAX_WAIT_MS) * 88)}%` }} />
      </div>
      {elapsed >= SKIP_AFTER_MS && (
        <button onClick={onDone} className="mt-8 text-sm text-white/60 underline underline-offset-4">Jump in</button>
      )}
    </motion.div>
  );
}
