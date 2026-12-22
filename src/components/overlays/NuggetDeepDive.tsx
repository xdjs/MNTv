import { ensureSupabaseSession } from "@/lib/ensureSupabaseSession";
import { BookmarkButton } from "@/components/BookmarkButton";
import { SHARED_STORIES } from "@/lib/stories/reader";
import { hasFactEvidence } from "../../../supabase/functions/_shared/hasFactEvidence";
import { useState, useCallback, useRef, useEffect } from "react";
import RemoteImage from "@/components/RemoteImage";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronRight, ExternalLink, ArrowLeft, Loader2 } from "lucide-react";
import type { Nugget, Source } from "@/mock/types";
import MusicNerdLogo from "@/components/MusicNerdLogo";
import { supabase } from "@/integrations/supabase/client";
import { isSafeUrl } from "@/lib/urlSafety";

interface Props {
  nugget: Nugget;
  source: Source | null;
  artist: string;
  trackTitle: string;
  onClose: () => void;
}

// Kind labels — matches companion page sections
const kindLabels: Record<string, string> = {
  artist: "History",
  track: "The Track",
  discovery: "Explore Next",
};

interface DeepDiveEntry {
  source?: Source;
  text: string;
  followUp?: string;
}

export default function NuggetDeepDive({ nugget, source: originalSource, artist, trackTitle, onClose }: Props) {
  const [entries, setEntries] = useState<DeepDiveEntry[]>([]);
  const [currentView, setCurrentView] = useState<'original' | number>('original');
  const source = currentView === "original" ? originalSource : entries[currentView]?.source;
  const [loading, setLoading] = useState(false);
  const [focusIndex, setFocusIndex] = useState(0);

  const buttonRefs = [useRef<HTMLButtonElement>(null), useRef<HTMLAnchorElement | HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const buttonCount = SHARED_STORIES || source?.url ? 3 : 2;

  useEffect(() => {
    buttonRefs[0].current?.focus();
  }, []);

  useEffect(() => {
    const idx = Math.min(focusIndex, buttonCount - 1);
    const ref = buttonRefs[buttonCount === 3 ? idx : (idx === 0 ? 0 : 2)];
    ref.current?.focus();
  }, [currentView, loading]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Backspace") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setFocusIndex(prev => {
          const next = Math.max(0, prev - 1);
          const ref = buttonRefs[buttonCount === 3 ? next : (next === 0 ? 0 : 2)];
          ref.current?.focus();
          return next;
        });
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setFocusIndex(prev => {
          const next = Math.min(buttonCount - 1, prev + 1);
          const ref = buttonRefs[buttonCount === 3 ? next : (next === 0 ? 0 : 2)];
          ref.current?.focus();
          return next;
        });
      }
      // Up/Down: scroll content first, then navigate entries at boundaries
      if (e.key === "ArrowUp") {
        e.preventDefault();
        const el = contentScrollRef.current;
        if (el && el.scrollTop > 0) {
          el.scrollBy({ top: -80, behavior: "smooth" });
        } else {
          setCurrentView(prev => {
            if (prev === 'original') return prev;
            if (prev === 0) return 'original';
            return prev - 1;
          });
          // Reset scroll to top for new content
          if (el) el.scrollTop = 0;
        }
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const el = contentScrollRef.current;
        if (el && el.scrollTop + el.clientHeight < el.scrollHeight - 2) {
          // Scroll down within current content
          el.scrollBy({ top: 80, behavior: "smooth" });
        } else {
          // At bottom of scroll — navigate to next entry
          setCurrentView(prev => {
            if (entries.length === 0) return prev;
            if (prev === 'original') return 0;
            if (typeof prev === 'number' && prev < entries.length - 1) return prev + 1;
            return prev;
          });
          // Reset scroll to top for new content
          if (el) el.scrollTop = 0;
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, buttonCount, source?.url, entries.length]);

  const explore = useCallback(async () => {
    if (SHARED_STORIES) {
      if (isSafeUrl(source?.url)) window.open(source.url, "_blank", "noopener,noreferrer");
      return;
    }
    setLoading(true);
    try {
      const context = [
        nugget.text,
        ...entries.map((e) => e.text),
      ].join("\n\n");

      const session = await ensureSupabaseSession();
      const { data, error } = await supabase.functions.invoke("generate-nuggets", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: {
          artist,
          title: trackTitle,
          deepDive: true,
          context,
          sourceUrl: originalSource?.url,
          sourceTitle: originalSource?.title,
          sourcePublisher: source?.publisher,
          imageCaption: nugget.imageCaption,
          imageQuery: nugget.imageCaption,
        },
      });

      if (error) throw error;
      if (data?.deepDive) {
        const newIndex = entries.length;
        setEntries((prev) => [...prev, {
          text: hasFactEvidence(data.deepDive, data.deepDive.source) ? data.deepDive.text : "No additional source-supported detail is available yet.",
          source: hasFactEvidence(data.deepDive, data.deepDive.source) ? data.deepDive.source : undefined,
        }]);
        setCurrentView(newIndex);
      }
    } catch (e) {
      console.error("Deep dive failed:", e);
      const newIndex = entries.length;
      setEntries((prev) => [...prev, {
        text: "Couldn't explore further right now. Try again in a moment.",
      }]);
      setCurrentView(newIndex);
    } finally {
      setLoading(false);
    }
  }, [nugget, entries, artist, trackTitle, source, originalSource]);

  // Determine current content to display
  const currentContent = currentView === 'original'
    ? { text: nugget.text, followUp: entries.length === 0 ? undefined : undefined }
    : entries[currentView];

  const totalPages = 1 + entries.length;
  const currentPage = currentView === 'original' ? 1 : currentView + 2;

  const contentKey = currentView === 'original' ? 'original' : `entry-${currentView}`;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="fixed inset-0 z-50 flex items-center justify-center"
    >
      {/* Backdrop — lighter for TV, let artwork show through */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3 }}
        className="absolute inset-0 bg-background/40 backdrop-blur-sm"
      />

      {/* Breathing glow — wraps the panel so it's not clipped by overflow-hidden */}
      <motion.div
        className="relative z-10 mx-3 md:mx-8 w-full max-w-3xl"
        initial={{ opacity: 0 }}
        animate={{
          opacity: 1,
          boxShadow: [
            "0 0 10px 3px hsl(330 90% 60% / 0.15), 0 0 30px 8px hsl(330 90% 60% / 0.06)",
            "0 0 24px 8px hsl(330 90% 60% / 0.45), 0 0 60px 16px hsl(330 90% 60% / 0.18)",
          ],
        }}
        transition={{
          opacity: { duration: 0.3 },
          boxShadow: { repeat: Infinity, repeatType: "reverse", duration: 2, ease: "easeInOut" },
        }}
        style={{ borderRadius: "1.5rem" }}
      >
      <motion.div
        initial={{ opacity: 0, scale: 0.6, x: 120, y: 40 }}
        animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
        exit={{ opacity: 0, scale: 0.7, x: 100, y: 30, transition: { duration: 0.25, ease: [0.4, 0, 1, 1] } }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        style={{ backgroundColor: SHARED_STORIES ? "hsl(0 0% 0% / 0.76)" : undefined }}
        className="apple-glass relative max-h-[80vh] md:max-h-[65vh] flex flex-col rounded-3xl overflow-hidden shadow-[0_8px_60px_hsl(0_0%_0%/0.35)]"
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-2 md:px-8 md:pt-6">
          <MusicNerdLogo size={28} glow />
          <div className="flex-1 min-w-0">
            <span className="text-xs font-semibold uppercase tracking-widest text-primary">
              {nugget.kindLabel || (SHARED_STORIES && nugget.kind === "context" ? "The album" : kindLabels[nugget.kind] || nugget.kind)}
            </span>
            <p className="text-xs md:text-sm text-muted-foreground mt-0.5 truncate">
              {artist} — {trackTitle}
            </p>
          </div>
          {totalPages > 1 && (
            <span className="rounded-full bg-primary/15 px-3 py-1 text-xs font-medium text-primary">
              {currentPage} / {totalPages}
            </span>
          )}
        </div>

        {/* Content area */}
        <div ref={contentScrollRef} className="flex-1 overflow-y-auto glass-scrollbar px-4 py-4 md:px-8 md:py-6 min-h-[120px] md:min-h-[200px]">
          {/* Side-by-side layout when image is present on original view */}
          {nugget.imageUrl && currentView === 'original' ? (
            <div className="flex flex-col md:flex-row gap-4 md:gap-6 h-full">
              {/* Image column */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: 0.2, duration: 0.3 } }}
                className="flex-shrink-0 md:w-[45%] flex flex-col"
              >
                <RemoteImage
                  src={nugget.imageUrl}
                  alt={nugget.imageCaption || nugget.headline || ""}
                  eager
                  className="w-full max-h-[35vh] md:max-h-[45vh] object-contain rounded-lg"
                />
                {nugget.imageCaption && (
                  <p className="text-xs text-muted-foreground mt-1.5 italic text-center">{nugget.imageCaption}</p>
                )}
              </motion.div>

              {/* Text column */}
              <div className="flex-1 min-w-0">
                <AnimatePresence mode="wait">
                  {loading ? (
                    <motion.div
                      key="loading"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15 }}
                      className="flex items-center justify-center gap-3 text-muted-foreground h-full"
                    >
                      <Loader2 size={20} className="animate-spin" />
                      <span className="text-lg">Exploring deeper…</span>
                    </motion.div>
                  ) : (
                    <motion.div
                      key={contentKey}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.25, ease: "easeOut" }}
                      className="space-y-4"
                    >
                      <p className="text-base md:text-xl leading-relaxed text-foreground/90">
                        {currentContent?.text}
                      </p>
                      {currentView === 'original' && source && (
                        <div className="flex items-center gap-2 rounded-lg bg-foreground/5 px-3 py-2 md:px-4 md:py-2.5 text-xs md:text-sm text-muted-foreground">
                          <span>{source.type === "youtube" ? "▶" : source.type === "article" ? "📄" : "🎙"}</span>
                          <span className="truncate">{source.title}</span>
                          <span className="text-foreground/20">·</span>
                          <span>{source.publisher}</span>
                        </div>
                      )}
                      {currentContent?.followUp && (
                        <p className="text-base text-primary/60 italic mt-2">💡 {currentContent.followUp}</p>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          ) : (
            /* No image — standard stacked layout */
            <AnimatePresence mode="wait">
              {loading ? (
                <motion.div
                  key="loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="flex items-center justify-center gap-3 text-muted-foreground"
                >
                  <Loader2 size={20} className="animate-spin" />
                  <span className="text-lg">Exploring deeper…</span>
                </motion.div>
              ) : (
                <motion.div
                  key={contentKey}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="space-y-4"
                >
                  <p className="text-base md:text-xl leading-relaxed text-foreground/90">
                    {currentContent?.text}
                  </p>
                  {currentView === 'original' && source && (
                    <div className="flex items-center gap-2 rounded-lg bg-foreground/5 px-3 py-2 md:px-4 md:py-2.5 text-xs md:text-sm text-muted-foreground">
                      <span>{source.type === "youtube" ? "▶" : source.type === "article" ? "📄" : "🎙"}</span>
                      <span className="truncate">{source.title}</span>
                      <span className="text-foreground/20">·</span>
                      <span>{source.publisher}</span>
                    </div>
                  )}
                  {currentContent?.followUp && (
                    <p className="text-base text-primary/60 italic mt-2">💡 {currentContent.followUp}</p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>

        {/* Action buttons — horizontal row, D-pad navigable */}
        <div className="flex flex-wrap items-center gap-2 md:gap-4 px-4 pb-4 pt-2 md:px-8 md:pb-6 border-t border-foreground/5">
          <button
            ref={buttonRefs[0] as React.RefObject<HTMLButtonElement>}
            onClick={explore}
            disabled={loading}
            className="flex items-center gap-1.5 md:gap-2 rounded-xl bg-primary/15 px-4 py-2.5 md:px-6 md:py-3 text-sm md:text-base font-medium text-primary transition-all hover:bg-primary/25 disabled:opacity-50 tv-focus-visible"
          >
            {SHARED_STORIES ? <ExternalLink size={16} /> : <ChevronRight size={16} />}
            {SHARED_STORIES ? "View source" : entries.length === 0 ? "Tell me more" : "Keep exploring"}
          </button>

          {SHARED_STORIES ? (
            <BookmarkButton expanded key={nugget.id} activeNugget={nugget} activeSource={source}
              artist={artist} trackTitle={trackTitle} ref={buttonRefs[1] as React.RefObject<HTMLButtonElement>} />
          ) : isSafeUrl(source?.url) && (
            <a
              ref={buttonRefs[1] as React.RefObject<HTMLAnchorElement>}
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 md:gap-2 rounded-xl bg-foreground/5 px-4 py-2.5 md:px-6 md:py-3 text-sm md:text-base text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground tv-focus-visible"
            >
              <ExternalLink size={14} />
              View Source
            </a>
          )}

          <div className="flex-1" />

          <button
            ref={buttonRefs[2] as React.RefObject<HTMLButtonElement>}
            onClick={onClose}
            className="flex items-center gap-1.5 md:gap-2 rounded-xl bg-foreground/5 px-4 py-2.5 md:px-6 md:py-3 text-sm md:text-base text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground tv-focus-visible"
          >
            <ArrowLeft size={14} />
            Back
          </button>
        </div>
      </motion.div>
      </motion.div>
    </motion.div>
  );
}
