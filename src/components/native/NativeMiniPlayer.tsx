import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import MiniPlayer from "./FloatingPlayer";
import { buildListenRoute } from "@/lib/listenRoute";
import { useChosenService, useNativeMusic } from "@/lib/native/useNativeMusic";
import { usePlayerGateOpen } from "@/lib/native/playerGate";

/**
 * The native app's floating player outside the story screen. It follows the
 * listener's music app itself (Spotify or Apple Music), not only songs MNTV
 * started, so whatever is playing shows here. Tap it to open that song's stories.
 */
export default function NativeMiniPlayer() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const service = useChosenService();
  const { nowPlaying: state, toggle, seek, next } = useNativeMusic(service);
  const gateOpen = usePlayerGateOpen();
  const [, tick] = useState(0);

  // Advance the progress line between the music app's state updates.
  useEffect(() => {
    if (!state || state.isPaused) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [state]);

  const hidden = !gateOpen || pathname.startsWith("/listen/") || !state || !service;
  const durationS = state ? state.durationMs / 1000 : 0;
  const positionMs = state
    ? Math.min(state.durationMs, state.positionMs + (state.isPaused ? 0 : Date.now() - state.receivedAt))
    : 0;
  const progress = state && state.durationMs > 0 ? (positionMs / state.durationMs) * 100 : 0;

  return (
    <AnimatePresence>
      {!hidden && state && (
        <motion.div
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
          className="fixed bottom-0 left-0 right-0 z-40 px-4"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)" }}
        >
          <MiniPlayer
            artUrl={state.albumArt ?? ""}
            trackTitle={state.title}
            artist={state.artist}
            isPlaying={!state.isPaused}
            progress={progress}
            duration={durationS}
            onToggle={toggle}
            onSeek={seek}
            onNext={state.canSkipNext ? next : undefined}
            onOpen={() => navigate(buildListenRoute({
              artist: state.artist, title: state.title, album: state.album, uri: state.uri,
              art: state.albumArt?.startsWith("data:") ? undefined : state.albumArt,
              streamingService: service ?? "Spotify",
            }))}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
