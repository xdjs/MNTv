// PROTOTYPE — after logging in, the listener picks where their music plays.
// Changeable later in the profile sheet.
import { motion } from "framer-motion";
import { Music } from "lucide-react";
import spotifyLogo from "@/assets/spotify-logo.png";
import type { NativeService } from "@/lib/native/useNativeMusic";

export function AppleMusicBadge({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <span className={`flex flex-shrink-0 items-center justify-center rounded-[22%] bg-gradient-to-b from-[#FA5C73] to-[#FA233B] ${className}`}>
      <Music className="h-[55%] w-[55%] text-white" strokeWidth={2.5} />
    </span>
  );
}

const rise = (i: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: 0.08 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] as const },
});

export default function NativeServicePicker({ onPick }: { onPick: (s: NativeService) => void }) {
  return (
    <div
      className="flex h-[100dvh] flex-col bg-black px-6 text-white"
      style={{ paddingTop: "max(env(safe-area-inset-top), 24px)", paddingBottom: "max(env(safe-area-inset-bottom), 24px)" }}
    >
      <div className="flex flex-1 flex-col justify-center">
        <motion.h1 {...rise(0)} className="text-[28px] font-bold leading-tight tracking-tight">
          What do you listen on?
        </motion.h1>
        <motion.p {...rise(1)} className="mt-2 text-[15px] text-white/60">
          Your music keeps playing in your app. MNTV follows along with the stories.
        </motion.p>

        <div className="mt-10 space-y-3">
          <motion.button
            {...rise(2)}
            onClick={() => onPick("Spotify")}
            className="flex w-full items-center gap-4 rounded-2xl bg-white/[0.06] p-4 text-left ring-1 ring-white/10 active:scale-[0.99]"
          >
            <img src={spotifyLogo} alt="" className="h-10 w-10 flex-shrink-0" />
            <span className="text-[17px] font-semibold">Spotify</span>
          </motion.button>
          <motion.button
            {...rise(3)}
            onClick={() => onPick("Apple Music")}
            className="flex w-full items-center gap-4 rounded-2xl bg-white/[0.06] p-4 text-left ring-1 ring-white/10 active:scale-[0.99]"
          >
            <AppleMusicBadge />
            <span className="text-[17px] font-semibold">Apple Music</span>
          </motion.button>
        </div>
      </div>
      <motion.p {...rise(4)} className="text-center text-[12px] text-white/40">
        You can change this anytime from your profile.
      </motion.p>
    </div>
  );
}
