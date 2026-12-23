import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAppleMusicToken } from "@/hooks/useAppleMusicToken";
import { fetchAppleMusicTaste, type AppleMusicTaste } from "@/hooks/useAppleMusicAuth";

interface Props {
  onLoaded: (taste: AppleMusicTaste) => void;
  onBusy?: (busy: boolean) => void;
  inBrowse?: boolean;
}

/** Retry only the library read with the current grant. No new popup or login. */
export default function AppleLibraryRetry({ onLoaded, onBusy, inBrowse }: Props) {
  const { getMusicUserToken } = useAppleMusicToken();
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const retry = async () => {
    if (status === "loading") return;
    setStatus("loading");
    onBusy?.(true);
    try {
      const token = getMusicUserToken();
      const result = token && await fetchAppleMusicTaste(token);
      if (!live.current) return;
      if (result && (!inBrowse || result.topTracks.length) && getMusicUserToken() === token) onLoaded(result);
      else setStatus("failed");
    } catch {
      if (live.current) setStatus("failed");
    } finally {
      if (live.current) onBusy?.(false);
    }
  };

  return (
    <div className="w-full rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-foreground">
      <p role="status">
        {status === "loading" ? "Reading your Apple Music library…"
          : status === "failed" ? "No songs came through. You can search for music or reconnect Apple Music."
          : inBrowse ? "No Apple Music songs loaded yet. Try again or search for a song."
          : "We couldn't pull your Apple Music library yet. Try again or continue to Browse and search for a song."}
      </p>
      <Button type="button" variant="link" onClick={retry} disabled={status === "loading"}
        onKeyDown={event => { if (event.key === "Enter") event.stopPropagation(); }}
        className="mt-1 h-11 px-0 font-semibold text-foreground underline underline-offset-4 hover:opacity-80">
        {status === "loading" ? "Loading…" : "Try again"}
      </Button>
    </div>
  );
}
