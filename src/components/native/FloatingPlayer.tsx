import { useRef, useState, useCallback, useEffect } from "react";
import RemoteImage from "@/components/RemoteImage";
import { Play, Pause, SkipBack, SkipForward } from "lucide-react";
import { extractDominantHsl } from "@/hooks/useAccentColor";

const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

interface MiniPlayerProps {
  artUrl: string;
  trackTitle: string;
  artist: string;
  isPlaying: boolean;
  progress: number;
  duration: number;
  onToggle: () => void;
  toggleDisabled?: boolean;
  onSeek: (seconds: number) => void;
  onPrev?: () => void;
  onNext?: () => void;
  /** Tapping the cover or title opens the full screen, like Spotify. */
  onOpen?: () => void;
}

export default function FloatingPlayer({
  artUrl,
  trackTitle,
  artist,
  isPlaying,
  progress,
  duration,
  onToggle,
  toggleDisabled,
  onSeek,
  onPrev,
  onNext,
  onOpen,
}: MiniPlayerProps) {
  const [scrubProgress, setScrubProgress] = useState<number | null>(null);
  // Ref for scrubbing state — avoids stale-state reads in onPointerMove
  // (setScrubbing is async, so the first few move events after pointerdown
  // would see false and bail if we used useState).
  const scrubbingRef = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);
  const lastSeekRef = useRef(0);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Force re-render for scrub thumb size — only toggled on down/up, not every move.
  const [scrubActive, setScrubActive] = useState(false);
  const displayProgress = scrubProgress !== null ? scrubProgress : progress;

  // Spotify-style card: a deep, muted shade of the cover's main color.
  const [cardColor, setCardColor] = useState<string | null>(null);
  useEffect(() => {
    if (!artUrl) { setCardColor(null); return; }
    let cancelled = false;
    extractDominantHsl(artUrl).then((hsl) => {
      if (cancelled) return;
      const [h, sat] = hsl.split(" ").map((v) => parseFloat(v));
      // Translucent, so the blur behind it reads as glass.
      setCardColor(`hsl(${h} ${Math.min(sat, 45)}% 22% / 0.62)`);
    });
    return () => { cancelled = true; };
  }, [artUrl]);

  const scrubToPosition = useCallback((clientX: number, commit: boolean) => {
    const bar = barRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    setScrubProgress(pct);
    const now = Date.now();
    if (commit || now - lastSeekRef.current > 150) {
      lastSeekRef.current = now;
      onSeek((pct / 100) * duration);
    }
    if (commit) {
      // Hold the visual position briefly so the progress prop can catch up
      // from the Spotify SDK, preventing a visible snap-back.
      if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
      commitTimerRef.current = setTimeout(() => setScrubProgress(null), 500);
    }
  }, [duration, onSeek]);

  useEffect(() => () => { if (commitTimerRef.current) clearTimeout(commitTimerRef.current); }, []);

  return (
    // Mirrors Spotify's mobile mini player: rounded card tinted from the
    // cover, small square art, stacked title and artist, plain white icons,
    // and a thin progress line along the bottom, inset inside the card.
    // Floating glass: translucent cover tint over a strong blur, a hairline
    // light edge, and a soft shadow so it hovers above the page.
    <div
      className="relative overflow-hidden rounded-[28px] border border-white/15 shadow-[0_10px_30px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl backdrop-saturate-150 transition-colors duration-700"
      style={{ backgroundColor: cardColor ?? "rgb(40 40 40 / 0.62)" }}
    >
      <div className="flex items-center gap-3 py-3 pl-3 pr-2.5">
        <div
          className={`flex min-w-0 flex-1 items-center gap-2.5 ${onOpen ? "cursor-pointer" : ""}`}
          onClick={onOpen}
          role={onOpen ? "button" : undefined}
          aria-label={onOpen ? `Open ${trackTitle}` : undefined}
        >
        {artUrl ? (
          <RemoteImage src={artUrl} alt="" eager className="h-10 w-10 flex-shrink-0 rounded-[16px] object-cover"
            fallback={<div className="h-10 w-10 flex-shrink-0 rounded bg-white/10" />} />
        ) : (
          <div className="h-10 w-10 flex-shrink-0 rounded bg-white/10" />
        )}
        <div className="min-w-0 flex-1 overflow-hidden">
          <div key={trackTitle} className="overflow-hidden">
            {trackTitle.length > 28 ? (
              <p className="animate-marquee whitespace-nowrap text-[14px] font-semibold leading-tight text-white"
                style={{ animationDuration: `${Math.max(5, Math.round(trackTitle.length * 0.25))}s` }}>
                {/* Two identical copies separated by a fixed gap.
                    translateX(-50%) lands exactly at the start of copy 2. */}
                <span>{trackTitle}</span>
                <span className="inline-block" style={{ width: "3rem" }} />
                <span>{trackTitle}</span>
                <span className="inline-block" style={{ width: "3rem" }} />
              </p>
            ) : (
              <p className="truncate whitespace-nowrap text-[14px] font-semibold leading-tight text-white">{trackTitle}</p>
            )}
          </div>
          <div className="mt-0.5 flex min-w-0 items-baseline gap-2">
            <p className="truncate text-[13px] leading-tight text-white/70">{artist}</p>
            {duration > 0 && (
              <span className="flex-shrink-0 text-[11px] tabular-nums text-white/50">
                {formatTime((displayProgress / 100) * duration)} / {formatTime(duration)}
              </span>
            )}
          </div>
        </div>
        </div>
        <div className="flex flex-shrink-0 items-center">
          {onPrev && (
            <button aria-label="Previous track" onClick={onPrev}
              className="flex h-10 w-10 items-center justify-center active:scale-90">
              <SkipBack className="h-5 w-5 text-white" fill="white" />
            </button>
          )}
          <button aria-label={isPlaying ? "Pause" : "Play"} onClick={onToggle} disabled={toggleDisabled}
            className="flex h-10 w-10 items-center justify-center active:scale-90 disabled:opacity-30">
            {isPlaying
              ? <Pause className="h-6 w-6 text-white" fill="white" />
              : <Play className="h-6 w-6 text-white" fill="white" />}
          </button>
          <button aria-label="Next track" disabled={!onNext} onClick={onNext}
            className={`flex h-10 w-10 items-center justify-center ${onNext ? "active:scale-90" : "cursor-not-allowed opacity-30"}`}>
            <SkipForward className="h-5 w-5 text-white" fill="white" />
          </button>
        </div>
      </div>

      {/* Progress: thin line along the bottom, inset like Spotify's. The
          touch area is taller than the line so it can still be scrubbed. */}
      <div
        className="absolute inset-x-7 bottom-0 z-10 h-3 cursor-pointer touch-none"
        onPointerDown={(e) => {
          if (!(duration > 0)) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubbingRef.current = true;
          setScrubActive(true);
          scrubToPosition(e.clientX, false);
        }}
        onPointerMove={(e) => {
          if (!scrubbingRef.current) return;
          scrubToPosition(e.clientX, false);
        }}
        onPointerUp={(e) => {
          if (scrubbingRef.current) scrubToPosition(e.clientX, true);
          scrubbingRef.current = false;
          setScrubActive(false);
        }}
        onPointerCancel={() => { scrubbingRef.current = false; setScrubActive(false); setScrubProgress(null); }}
      >
        <div ref={barRef} className={`absolute inset-x-0 bottom-1 overflow-hidden rounded-full bg-white/25 ${scrubActive ? "h-1" : "h-[2px]"}`}>
          <div className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: `${displayProgress}%` }} />
        </div>
      </div>
    </div>
  );
}
