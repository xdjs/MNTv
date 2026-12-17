import MusicNerdLogo from "@/components/MusicNerdLogo";
import AnimatedDots from "@/components/AnimatedDots";

export default function StoryResearchStatus({ message, busy }: { message?: string; busy: boolean }) {
  if (!message) return null;
  return (
    <div role="status" className="flex max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-full border border-white/10 bg-black/60 px-4 py-2.5">
      <MusicNerdLogo size={18} glow={false} />
      <span className="text-center text-sm font-medium text-foreground/70 select-none">
        {message}{busy && <AnimatedDots />}
      </span>
    </div>
  );
}
