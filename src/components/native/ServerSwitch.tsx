import { firstPlayEnabled } from "@/lib/stories/firstPlayEnabled";
import { useStoriesEnvironment } from "@/hooks/useStoriesEnvironment";
import { storiesApi, switchStoriesEnvironment, type StoriesEnvironment } from "@/lib/stories/environment";
import { cn } from "@/lib/utils";

const labels: Record<StoriesEnvironment, string> = { staging: "Staging", production: "Production" };

/** Internal TestFlight builds only. The public build compiles this out. */
export default function ServerSwitch() {
  const environment = useStoriesEnvironment();
  const host = new URL(storiesApi().origin).host;
  return (
    <>
      <p className="mt-7 text-[13px] font-semibold text-white/50">API environment</p>
      <div className="mt-2 flex gap-1 rounded-full bg-white/10 p-1 text-sm">
        {(["staging", "production"] as const).map(name => (
          <button
            key={name}
            onClick={() => switchStoriesEnvironment(name)}
            aria-pressed={environment === name}
            className={cn("flex-1 rounded-full py-2 transition-colors",
              environment === name ? "bg-white font-semibold text-black" : "text-white/70")}
          >
            {labels[name]}
          </button>
        ))}
      </div>
      <p role="status" className="mt-2 text-center text-[13px] text-white/60">
        {labels[environment]} · {host}
        {firstPlayEnabled() ? " · Playback can request research" : " · Research requests are off"}
      </p>
    </>
  );
}
