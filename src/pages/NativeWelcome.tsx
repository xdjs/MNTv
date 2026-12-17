// PROTOTYPE (iOS shell): first screen. Log in or create a MusicNerd account
// (Privy, shared across MusicNerd apps). Privy's email flow covers both:
// a new email creates the account, a known one logs in.
import { motion } from "framer-motion";
import logo from "@/assets/musicnerd-logo.png";

const rise = (delay: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] as const },
});

export default function NativeWelcome({
  ready,
  onLogin,
  onSkip,
}: {
  ready: boolean;
  onLogin: () => void;
  onSkip: () => void;
}) {
  return (
    <div
      className="relative flex h-[100dvh] flex-col overflow-hidden bg-black text-white"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "max(env(safe-area-inset-bottom), 16px)" }}
    >
      {/* Soft brand glow behind the logo */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[28%] h-[28rem] w-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ background: "radial-gradient(circle, hsl(var(--primary) / 0.22), transparent 65%)" }}
      />

      <div className="relative flex flex-1 flex-col items-center justify-center px-8 text-center">
        <motion.div {...rise(0)} className="relative mb-9">
          <div className="research-rim research-rim--glow" style={{ borderRadius: 9999 }} aria-hidden />
          <div className="research-rim" style={{ borderRadius: 9999 }} aria-hidden />
          <img src={logo} alt="MusicNerd" className="relative h-28 w-28 rounded-full" />
        </motion.div>

        <motion.h1 {...rise(0.12)} className="text-[34px] font-bold leading-tight tracking-tight">
          MusicNerd TV
        </motion.h1>
        <motion.p {...rise(0.22)} className="mt-3 max-w-[18rem] text-[15px] leading-relaxed text-white/60">
          The stories behind the music.
        </motion.p>
      </div>

      <div className="relative mx-auto w-full max-w-sm px-6">
        <motion.button
          {...rise(0.36)}
          whileTap={{ scale: 0.97 }}
          onClick={onLogin}
          disabled={!ready}
          className="h-14 w-full rounded-full bg-primary text-[16px] font-bold text-black disabled:opacity-50"
        >
          Create account
        </motion.button>
        <motion.button
          {...rise(0.44)}
          whileTap={{ scale: 0.97 }}
          onClick={onLogin}
          disabled={!ready}
          className="mt-3 h-14 w-full rounded-full border border-white/20 text-[16px] font-semibold text-white disabled:opacity-50"
        >
          Log in
        </motion.button>
        <motion.p {...rise(0.52)} className="mt-5 text-center text-xs text-white/40">
          One account for every MusicNerd app.
        </motion.p>
        <motion.button
          {...rise(0.58)}
          onClick={onSkip}
          className="mx-auto mt-2 block py-2 text-xs text-white/40 underline underline-offset-2"
        >
          Not now
        </motion.button>
      </div>
    </div>
  );
}
