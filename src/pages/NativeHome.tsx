// PROTOTYPE — landing page for the iOS shell.
//
// After logging in, the listener picks Spotify (App Remote) or Apple Music
// (native MusicKit). Music always plays in that app; home shows what it's
// playing, the listener's own rows from it, and songs with stories ready.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { createPortal } from "react-dom";
import { Search, UserRound } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { usePrivyAuth } from "@/lib/native/privyStore";
import { useMusicNerdPhoto } from "@/lib/native/useMusicNerdPhoto";
import NativeWelcome from "./NativeWelcome";
import logo from "@/assets/musicnerd-logo.png";
import { useUserProfile } from "@/hooks/useMusicNerdState";
import type { UserProfile } from "@/mock/types";
import { ensureSupabaseSession } from "@/lib/ensureSupabaseSession";
import { buildListenRoute } from "@/lib/listenRoute";
import { STAGING_STORIES } from "@/lib/stories/reader";
import { stagingTracks } from "@/lib/stories/stagingCatalog";
import { DEMO_TRACKS } from "@/data/seedNuggets";
import SearchOverlay from "@/components/SearchOverlay";
import spotifyLogo from "@/assets/spotify-logo.png";
import { setPlayerGateOpen } from "@/lib/native/playerGate";
import { AppleMusic } from "@/lib/native/appleMusic";
import { useChosenService, saveChosenService, useNativeMusic, type NativeService } from "@/lib/native/useNativeMusic";
import NativeServicePicker, { AppleMusicBadge } from "./NativeServicePicker";
import { cn } from "@/lib/utils";

type Tier = UserProfile["calculatedTier"];
const TIERS: { id: Tier; label: string; blurb: string }[] = [
  { id: "casual", label: "Casual", blurb: "3 stories per song: the highlights." },
  { id: "curious", label: "Curious", blurb: "6 stories per song: how it came together." },
  { id: "nerd", label: "Nerd", blurb: "9 stories per song: the deepest cuts." },
];

export default function NativeHome() {
  const navigate = useNavigate();
  const { profile, saveProfile } = useUserProfile();
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const musicNerd = usePrivyAuth();
  // "Not now" lasts for this launch only, so the welcome screen returns
  // next time until the listener has an account.
  const [skippedLogin, setSkippedLogin] = useState(() => sessionStorage.getItem("mntv.loginSkipped") === "1");
  // If Privy can't start (offline, origin not allowed), stop holding on the
  // logo after a few seconds and show the welcome screen anyway.
  const [privySlow, setPrivySlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setPrivySlow(true), 5000);
    return () => clearTimeout(t);
  }, []);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const chosenService = useChosenService();
  const service = STAGING_STORIES ? "Apple Music" : chosenService;
  const music = useNativeMusic(service, true);
  // Local state drives the toggle so it responds on tap, independent of
  // when the saved profile round-trips (DB hydration can lag behind).
  const [tier, setTier] = useState<Tier>(profile?.calculatedTier ?? "curious");

  // Anonymous session + a profile on the chosen service, so the existing
  // Listen route, search and player all follow that service.
  useEffect(() => {
    if (STAGING_STORIES || !service) return;
    ensureSupabaseSession()
      .then(() => {
        if (profile?.streamingService !== service) {
          return saveProfile({ ...(profile ?? {}), streamingService: service, calculatedTier: tier });
        }
      })
      .catch((e: Error) => setSessionError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the service changes
  }, [service]);

  const listen = (t: { artist: string; title: string; album?: string; uri?: string; art?: string }) =>
    navigate(buildListenRoute({ ...t, streamingService: service ?? "Spotify" }));

  const openRowItem = (item: { title: string; subtitle: string; uri: string }) => {
    if (/^(spotify:track|apple:song):/.test(item.uri)) {
      listen({ artist: item.subtitle, title: item.title, uri: item.uri });
      return;
    }
    // Album, playlist, mix or station: start it in the music app, then open
    // the first song it plays.
    music.playItem(item, (np) => listen({ artist: np.artist, title: np.title, album: np.album, uri: np.uri }));
  };

  const pickTier = (id: Tier) => {
    setTier(id);
    saveProfile({ ...(profile ?? { streamingService: service ?? ("Spotify" as const) }), calculatedTier: id });
  };

  // Splash until Privy knows whether there's a session (so a logged-in
  // listener never sees the welcome screen flash), then welcome or home.
  const screen: "splash" | "welcome" | "choose" | "home" =
    STAGING_STORIES ? "home"
    : !musicNerd.ready && !skippedLogin && !privySlow ? "splash"
    : !musicNerd.authenticated && !skippedLogin ? "welcome"
    : !service ? "choose"
    : "home";

  // The floating player belongs to the signed-in app, not the welcome flow.
  useEffect(() => setPlayerGateOpen(screen === "home"), [screen]);

  const initial = (musicNerd.email ?? "").trim().charAt(0).toUpperCase();
  const { url: photo } = useMusicNerdPhoto();
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => setPhotoFailed(false), [photo]);
  const showPhoto = !!photo && !photoFailed;

  // Welcome → home: the welcome screen lifts away and softens while home
  // rises in underneath, instead of a hard cut after logging in.
  const preHome = screen !== "home" ? (
        <motion.div
          key={screen}
          exit={{ opacity: 0, scale: 1.04, filter: "blur(8px)" }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          {screen === "splash" ? (
            <div className="flex min-h-screen items-center justify-center bg-black">
              <img src={logo} alt="" className="h-20 w-20 rounded-full opacity-90" />
            </div>
          ) : screen === "choose" ? (
            <NativeServicePicker onPick={saveChosenService} />
          ) : (
            <NativeWelcome
              ready={musicNerd.ready}
              onLogin={() => musicNerd.login()}
              onSkip={() => { sessionStorage.setItem("mntv.loginSkipped", "1"); setSkippedLogin(true); }}
            />
          )}
        </motion.div>
  ) : null;

  return (
    <AnimatePresence mode="wait">
    {preHome ?? (
    <motion.div
      key="home"
      className="min-h-screen bg-black text-white"
      style={{ paddingTop: "max(env(safe-area-inset-top), 16px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 96px)" }}
      initial={{ opacity: 0, y: 16, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="mx-auto max-w-md px-5">
        {/* Top bar: brand left, profile right. Level and account live in
            the profile sheet, so the top of the screen stays quiet. */}
        <header className="flex items-center justify-between py-2">
          <div className="flex items-center gap-2.5">
            <img src={logo} alt="" className="h-8 w-8 rounded-full" />
            <span className="text-[17px] font-bold tracking-tight">MusicNerd TV</span>
          </div>
          {STAGING_STORIES ? (
            <span className="text-xs font-medium text-white/60">Staging</span>
          ) : <button
            onClick={() => setProfileOpen(true)}
            aria-label="Profile"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-sm font-bold active:scale-95"
          >
            {musicNerd.authenticated && showPhoto ? (
              <img src={photo!} alt="Your profile" className="h-full w-full rounded-full object-cover" onError={() => setPhotoFailed(true)} />
            ) : musicNerd.authenticated && initial ? (
              <span className="flex h-full w-full items-center justify-center rounded-full bg-primary text-black">{initial}</span>
            ) : (
              <UserRound className="h-5 w-5 text-white/80" />
            )}
          </button>}
        </header>

        {sessionError && <p className="mt-2 text-sm text-red-400">Couldn't start a session: {sessionError}</p>}

        <button
          onClick={() => setSearchOpen(true)}
          className="mt-4 flex h-12 w-full items-center gap-3 rounded-xl bg-white px-4 text-left text-[15px] font-medium text-black/60 active:scale-[0.99]"
        >
          <Search className="h-5 w-5 text-black/70" />
          Search a song or artist
        </button>

        {/* Setup: what the music app needs before home can show your music. */}
        {music.setup && (
          <SetupCard need={music.setup.kind} onRun={music.runSetup} />
        )}

        {music.nowPlaying && (
          <section className="mt-7">
            <h2 className="mb-3 text-[19px] font-bold">
              {music.nowPlaying.isPaused ? "Pick up where you left off" : `Now playing in ${service}`}
            </h2>
            <button
              onClick={() =>
                listen({
                  artist: music.nowPlaying.artist,
                  title: music.nowPlaying.title,
                  album: music.nowPlaying.album,
                  uri: music.nowPlaying.uri,
                  art: music.nowPlaying.albumArt?.startsWith("data:") ? undefined : music.nowPlaying.albumArt,
                })
              }
              className="flex w-full items-center gap-4 rounded-xl bg-white/5 p-3 text-left"
            >
              {music.nowPlaying.albumArt ? (
                <img src={music.nowPlaying.albumArt} alt="" className="h-16 w-16 rounded" />
              ) : (
                <div className="h-16 w-16 rounded bg-white/10" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{music.nowPlaying.title}</p>
                <p className="truncate text-sm text-white/60">{music.nowPlaying.artist}</p>
              </div>
              <span className="flex-shrink-0 text-sm font-semibold text-primary">The story ▶</span>
            </button>
          </section>
        )}

        {/* The listener's own rows from their music app. */}
        {music.sections.map((section) => (
          <section key={section.uri || section.title} className="mt-8">
            <h2 className="mb-3 text-[19px] font-bold">{section.title}</h2>
            <div className="-mx-5 flex gap-3 overflow-x-auto scrollbar-hide px-5">
              {section.items.map((item) => (
                <button key={item.uri} onClick={() => openRowItem(item)} className="w-32 flex-shrink-0 text-left">
                  {item.image ? (
                    <img src={item.image} alt="" className="aspect-square w-full rounded object-cover" />
                  ) : (
                    <div className="aspect-square w-full rounded bg-white/10" />
                  )}
                  <p className="mt-1.5 truncate text-[13px] font-semibold">{item.title}</p>
                  {item.subtitle && <p className="truncate text-xs text-white/50">{item.subtitle}</p>}
                </button>
              ))}
            </div>
          </section>
        ))}

        {STAGING_STORIES && (
          <section className="mt-8">
            <h2 className="text-[19px] font-bold">Demo Stories</h2>
            <p className="mt-1 mb-4 text-[13px] text-white/60">Try these songs to check the Music Nerd stories feed.</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-5">
              {stagingTracks(true).map(song => (
                <button key={song.uri} onClick={async () => {
                  // A fresh tap on a paused song should resume where the
                  // listener left off. Returning to Listen alone must not.
                  const state = (await AppleMusic.getState().catch(() => null))?.state;
                  if (state?.uri === song.uri && state.isPaused) await AppleMusic.resume().catch(() => {});
                  navigate(song.href);
                }} className="min-w-0 text-left active:scale-[0.99]">
                  <img src={song.imageUrl} className="aspect-square w-full rounded object-cover" alt="" />
                  <p className="mt-1.5 truncate text-[13px] font-semibold">{song.title}</p>
                  <p className="truncate text-xs text-white/60">{song.artist}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Songs whose stories are ready instantly: something to tap before
            the music app connects, and for listeners new to MNTV. */}
        {!STAGING_STORIES && <section className="mt-8">
          <h2 className="text-[19px] font-bold">Demo Stories</h2>
          <p className="mb-3 text-[13px] text-white/50">Ready instantly. Tap one to see how it works.</p>
          <div className="-mx-5 flex gap-3 overflow-x-auto scrollbar-hide px-5">
            {DEMO_TRACKS.slice(0, 12).map((t) => (
              <button
                key={t.id}
                onClick={() => listen({ artist: t.artist, title: t.title, album: t.album, uri: t.trackUri, art: t.coverArtUrl })}
                className="w-36 flex-shrink-0 text-left"
              >
                <img src={t.coverArtUrl} alt="" className="aspect-square w-full rounded object-cover" loading="lazy" />
                <p className="mt-1.5 truncate text-[13px] font-semibold">{t.title}</p>
                <p className="truncate text-xs text-white/50">{t.artist}</p>
              </button>
            ))}
          </div>
        </section>}

        <p className="mt-10 flex items-center justify-center gap-2 pb-8 text-[11px] text-white/40">
          {service === "Apple Music"
            ? <AppleMusicBadge className="h-3.5 w-3.5 opacity-70" />
            : <img src={spotifyLogo} alt="" className="h-3.5 w-3.5 opacity-60" />}
          Music plays in {service ?? "Spotify"}
        </p>
      </div>

      {createPortal(<SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />, document.body)}

      {/* Profile sheet: account and story level. Rendered on <body>: the
          page's fade-in leaves a filter on its wrapper, and on iOS that pins
          fixed children to the page instead of the screen. */}
      {createPortal(
      <AnimatePresence>

        {profileOpen && (
          <>
            <motion.div
              className="fixed inset-0 z-40 bg-black/60"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setProfileOpen(false)}
            />
            <motion.div
              className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl bg-[#161616] px-6 pt-3"
              style={{ paddingBottom: "max(env(safe-area-inset-bottom), 24px)" }}
              initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 38 }}
              drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }}
              onDragEnd={(_, info) => { if (info.offset.y > 80) setProfileOpen(false); }}
            >
              <div className="mx-auto mb-5 h-1 w-10 rounded-full bg-white/20" />

              {musicNerd.authenticated ? (
                <div className="flex items-center gap-3">
                  {showPhoto ? (
                    <img src={photo!} alt="" className="h-11 w-11 rounded-full object-cover" onError={() => setPhotoFailed(true)} />
                  ) : (
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-base font-bold text-black">{initial || "M"}</span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold">MusicNerd account</p>
                    {musicNerd.email && <p className="truncate text-[13px] text-white/50">{musicNerd.email}</p>}
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-[17px] font-bold">Save the stories you love</p>
                  <p className="mt-1 text-[13px] text-white/50">One account for every MusicNerd app.</p>
                  <button
                    onClick={() => { setProfileOpen(false); musicNerd.login(); }}
                    disabled={!musicNerd.ready}
                    className="mt-4 h-12 w-full rounded-full bg-primary text-[15px] font-bold text-black disabled:opacity-50"
                  >
                    Log in or create account
                  </button>
                </div>
              )}

              <p className="mt-7 text-[13px] font-semibold text-white/50">How deep do you want to go?</p>
              <div className="mt-2 flex gap-1 rounded-full bg-white/10 p-1 text-sm">
                {TIERS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => pickTier(t.id)}
                    aria-pressed={tier === t.id}
                    className={cn("relative flex-1 rounded-full py-2 transition-colors", tier === t.id ? "font-semibold text-black" : "text-white/70")}
                  >
                    {tier === t.id && (
                      <motion.span layoutId="tier-pill" className="absolute inset-0 rounded-full bg-white"
                        transition={{ type: "spring", stiffness: 500, damping: 35 }} />
                    )}
                    <span className="relative">{t.label}</span>
                  </button>
                ))}
              </div>
              <AnimatePresence mode="wait">
                <motion.p
                  key={tier}
                  initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.18 }}
                  className="mt-2 text-center text-[13px] text-white/60"
                >
                  {TIERS.find((t) => t.id === tier)?.blurb}
                </motion.p>
              </AnimatePresence>

              <p className="mt-7 text-[13px] font-semibold text-white/50">Music plays in</p>
              <div className="mt-2 flex gap-1 rounded-full bg-white/10 p-1 text-sm">
                {(["Spotify", "Apple Music"] as NativeService[]).map((s) => (
                  <button
                    key={s}
                    onClick={() => saveChosenService(s)}
                    aria-pressed={service === s}
                    className={cn("relative flex-1 rounded-full py-2 transition-colors", service === s ? "font-semibold text-black" : "text-white/70")}
                  >
                    {service === s && (
                      <motion.span layoutId="service-pill" className="absolute inset-0 rounded-full bg-white"
                        transition={{ type: "spring", stiffness: 500, damping: 35 }} />
                    )}
                    <span className="relative">{s}</span>
                  </button>
                ))}
              </div>

              {musicNerd.authenticated && (
                <button
                  onClick={() => { setProfileOpen(false); musicNerd.logout(); }}
                  className="mt-7 w-full py-2 text-center text-[13px] text-white/50"
                >
                  Log out
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>,
      document.body,
      )}
    </motion.div>
    )}
    </AnimatePresence>
  );
}

const SETUP_COPY: Record<string, { title: string; body: string }> = {
  getSpotify: { title: "Get Spotify", body: "MNTV plays your music through the Spotify app." },
  wakeSpotify: { title: "Bring in your Spotify", body: "Pick up your last song and see your recent music here." },
  allowAppleMusic: { title: "Connect Apple Music", body: "Allow MNTV to play your music and see what you've been listening to." },
  appleMusicDenied: { title: "Apple Music is off for MNTV", body: "Turn on Media & Apple Music for MNTV in Settings." },
  appleSubscription: { title: "Apple Music subscription needed", body: "MNTV plays full songs through your Apple Music subscription." },
};

function SetupCard({ need, onRun }: { need: string; onRun: () => void }) {
  const copy = SETUP_COPY[need];
  const apple = /apple/i.test(need);
  return (
    <button
      onClick={onRun}
      className="mt-6 flex w-full items-center gap-4 rounded-xl bg-white/5 p-4 text-left active:scale-[0.99]"
    >
      {apple ? <AppleMusicBadge /> : <img src={spotifyLogo} alt="" className="h-10 w-10 flex-shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">{copy.title}</p>
        <p className="text-[13px] text-white/50">{copy.body}</p>
      </div>
    </button>
  );
}
