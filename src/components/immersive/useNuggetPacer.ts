import { useCallback, useEffect, useRef } from "react";

interface NuggetIdentity {
  id: string;
}

interface UseNuggetPacerOptions<T extends NuggetIdentity> {
  nuggets: T[];
  unlockedIds: Set<string>;
  trackKey: string;
  onShow: (index: number) => void;
  /** Hold time for the nugget currently on screen. */
  minDisplayMs?: number;
  /** True while the reader is engaged (scrolled into the body, deep dive
   *  open). Nothing auto-advances until it clears. */
  paused?: boolean;
}

/** After the reader returns to the headline, the next nugget waits at least this long. */
export const RESUME_GRACE_MS = 4_000;

// Paces nugget reveal for the immersive view. Newly-unlocked nuggets are
// queued and dispatched via onShow one at a time, with at least
// minDisplayMs between dispatches, so fast-arriving streams don't yank
// the reader mid-sentence or silently drop intermediate entries.
//
// The track-change reset is authoritative: when trackKey flips, the queue,
// pending timer, prevUnlockedCount, and user-takeover flag are all cleared
// before the next unlockedIds tick runs.
//
// cancelPending() hands control back to the user (e.g. on a manual swipe):
// the pending queue and timer are cleared, and the pacer stops auto-advancing
// for the rest of the track so arrivals that land after the swipe don't yank
// the reader off the nugget they chose.
export function useNuggetPacer<T extends NuggetIdentity>({
  nuggets,
  unlockedIds,
  trackKey,
  onShow,
  minDisplayMs = 10_000,
  paused = false,
}: UseNuggetPacerOptions<T>) {
  const pausedRef = useRef(paused);
  const pendingQueueRef = useRef<number[]>([]);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nuggetShownAtRef = useRef(0);
  const prevUnlockedCountRef = useRef(0);
  const prevTrackKeyRef = useRef(trackKey);
  const userTookOverRef = useRef(false);

  // Keep onShow in a ref so the effect doesn't re-run each render as the
  // parent recreates the callback. Same treatment for minDisplayMs so a
  // timer scheduled on an old closure still honors the latest value.
  const onShowRef = useRef(onShow);
  useEffect(() => {
    onShowRef.current = onShow;
  }, [onShow]);
  const minDisplayMsRef = useRef(minDisplayMs);

  const clearAdvanceTimer = () => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  };

  const scheduleNext = () => {
    // removed userTookOverRef gate. Previously a
    // single manual swipe permanently disabled auto-advance for the
    // rest of the track, which silently broke the "nuggets keep
    // arriving as the song plays" UX. Auto-advance now resumes after
    // any swipe — the minDisplayMs window still gives the user time
    // to read what they swiped to.
    if (advanceTimerRef.current) return;
    if (pausedRef.current) return;
    if (pendingQueueRef.current.length === 0) return;
    const elapsed = Date.now() - nuggetShownAtRef.current;
    const wait = Math.max(0, minDisplayMsRef.current - elapsed);
    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      const next = pendingQueueRef.current.shift();
      if (next !== undefined) {
        nuggetShownAtRef.current = Date.now();
        onShowRef.current(next);
        scheduleNext();
      }
    }, wait);
  };

  // Stable reference so callers can list this in useCallback deps without
  // causing a new identity every render. The body only reads refs, which
  // are themselves stable, so an empty dep list is safe.
  const cancelPending = useCallback(() => {
    // Cancel the in-flight advance timer (so a manual swipe doesn't
    // get yanked one beat later by a queued auto-advance), but DO NOT
    // permanently disable auto-advance. Previously this set
    // userTookOverRef=true and never reset it until track change,
    // which silently killed wave 2/3 nugget reveal as the song
    // progressed.
    pendingQueueRef.current = [];
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    // Stamp shown-at to NOW so the next auto-advance still respects
    // the minDisplayMs window after the manual swipe.
    nuggetShownAtRef.current = Date.now();
  }, []);

  // The nugget on screen changed, and with it its hold time: re-time any
  // pending advance against the new value.
  useEffect(() => {
    if (minDisplayMsRef.current === minDisplayMs) return;
    minDisplayMsRef.current = minDisplayMs;
    clearAdvanceTimer();
    scheduleNext();
    // scheduleNext only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minDisplayMs]);

  // Reader engaged: stop the clock. Back at the headline: give them a
  // moment before the next card, however long they were away.
  useEffect(() => {
    if (pausedRef.current === paused) return;
    pausedRef.current = paused;
    if (paused) {
      clearAdvanceTimer();
      return;
    }
    const graceStart = Date.now() - minDisplayMsRef.current + RESUME_GRACE_MS;
    nuggetShownAtRef.current = Math.max(nuggetShownAtRef.current, graceStart);
    scheduleNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  // Track change: reset before any unlockedIds effect runs for the new track.
  useEffect(() => {
    if (trackKey !== prevTrackKeyRef.current) {
      prevTrackKeyRef.current = trackKey;
      pendingQueueRef.current = [];
      clearAdvanceTimer();
      prevUnlockedCountRef.current = 0;
      nuggetShownAtRef.current = 0;
      userTookOverRef.current = false;
    }
  }, [trackKey]);

  useEffect(() => {
    const unlockedIndices: number[] = [];
    for (let i = 0; i < nuggets.length; i++) {
      if (unlockedIds.has(nuggets[i].id)) unlockedIndices.push(i);
    }
    const newCount = unlockedIndices.length;
    const oldCount = prevUnlockedCountRef.current;
    if (newCount <= oldCount) {
      // Defensive: if nuggets ever shrink mid-track we just sync the counter.
      // Track-change reset is the authoritative zeroing path.
      prevUnlockedCountRef.current = newCount;
      return;
    }

    const newlyAdded = unlockedIndices.slice(oldCount);
    prevUnlockedCountRef.current = newCount;

    if (oldCount === 0) {
      const [first, ...rest] = newlyAdded;
      nuggetShownAtRef.current = Date.now();
      onShowRef.current(first);
      pendingQueueRef.current.push(...rest);
    } else {
      pendingQueueRef.current.push(...newlyAdded);
    }
    scheduleNext();
    // minDisplayMs intentionally omitted — it's consumed via minDisplayMsRef
    // inside scheduleNext, and a dedicated ref-sync effect keeps that ref
    // up to date. Listing minDisplayMs here would trigger a full unlockedIds
    // pass on every change for no behavioral gain.
  }, [unlockedIds, nuggets]);

  useEffect(() => () => clearAdvanceTimer(), []);

  return { cancelPending };
}
