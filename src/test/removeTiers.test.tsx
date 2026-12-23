import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useEffect } from "react";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";

// Listener tiers are gone: onboarding has no tier step, every generation
// request carries the one fixed depth, and a profile stored with an old
// tier choice behaves the same as any other.

const { invokeMock, syncPatch, appleAuth } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  syncPatch: { current: null as null | Record<string, unknown> },
  appleAuth: { initiate: vi.fn(), taste: vi.fn() },
}));

vi.mock("@/contexts/AuthContext", () => ({
  // `user: null` keeps useUserProfile off the DB path; `session` satisfies
  // the route-level checks inside Connect.
  useAuth: () => ({ session: { user: { id: "u1" } }, user: null, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const rows = { data: [], error: null };
  const chain: Record<string, unknown> = { then: (resolve: (v: typeof rows) => unknown) => resolve(rows) };
  for (const m of ["select", "or", "eq", "in", "ilike", "limit", "order"]) chain[m] = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
  return {
    supabase: {
      from: () => chain,
      functions: { invoke: invokeMock },
      auth: { signOut: vi.fn().mockResolvedValue({ error: null }) },
    },
  };
});
vi.mock("@/hooks/useSpotifyAuth", () => ({
  SPOTIFY_OAUTH_PENDING_KEY: "musicnerd_spotify_oauth_pending",
  signInWithSpotify: vi.fn(),
  prewarmSpotifyTaste: vi.fn(),
}));
vi.mock("@/hooks/useSpotifyPostSigninSync", () => ({
  // Stands in for the post-OAuth taste fetch: hands the patch back once.
  useSpotifyPostSigninSync: ({ onSynced }: { onSynced: (p: Record<string, unknown>) => void }) => {
    useEffect(() => {
      if (syncPatch.current) onSynced(syncPatch.current);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return { syncing: false, syncError: null, retrySync: vi.fn() };
  },
}));
vi.mock("@/hooks/useAppleMusicAuth", () => ({
  initiateAppleMusicAuth: () => appleAuth.initiate(),
  fetchAppleMusicTaste: () => appleAuth.taste(),
}));
vi.mock("@/contexts/PlayerContext", () => {
  // One stable object: usePreGeneratedStories keys an effect on setNuggetCache.
  const player = { setNuggetCache: vi.fn(), getNuggetCache: vi.fn() };
  return { usePlayer: () => player };
});
vi.mock("@/hooks/useAppleMusicToken", () => ({ useAppleMusicToken: () => ({ hasMusicToken: false, getMusicUserToken: () => "music-user-token" }) }));
vi.mock("@/lib/ensureSupabaseSession", () => ({ ensureSupabaseSession: vi.fn().mockResolvedValue(undefined) }));

import Connect from "@/pages/Connect";
import PreparingExperience from "@/pages/PreparingExperience";
import { PreGenGateProvider, usePreGenGate, PREGEN_GATE_STORAGE_KEY } from "@/contexts/PreGenGateContext";
import { StoriesProvider } from "@/contexts/StoriesContext";
import { ArtistUpdatesProvider } from "@/contexts/ArtistUpdatesContext";
import { getStoredProfile } from "@/hooks/useMusicNerdState";
import { STORY_DEPTH } from "@/lib/storyDepth";

const TIER_COPY = /choose your vibe|pick your nerd level|casual|curious|hardcore|nerd mode|tier/i;

function PreparingStub() {
  const { search } = useLocation();
  const { preGenAllowed } = usePreGenGate();
  return <div data-testid="preparing" data-search={search} data-gate={String(preGenAllowed)} />;
}

function renderConnect() {
  return render(
    <MemoryRouter initialEntries={["/connect"]}>
      <PreGenGateProvider>
        <Routes>
          <Route path="/connect" element={<Connect />} />
          <Route path="/preparing" element={<PreparingStub />} />
        </Routes>
      </PreGenGateProvider>
    </MemoryRouter>,
  );
}

const storedNerdProfile = {
  streamingService: "Spotify",
  calculatedTier: "nerd",
  topArtists: ["The Band"],
  artistIds: { "The Band": "spotify-id" },
  trackImages: [{ title: "The Weight", artist: "The Band", imageUrl: "", uri: "spotify:track:0123456789abcdefghijkl" }],
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  syncPatch.current = null;
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ data: null, error: null });
  appleAuth.initiate.mockReset();
  appleAuth.taste.mockReset();
});
afterEach(cleanup);

describe("onboarding without a tier step", () => {
  it("Spotify: saves the profile and goes to /preparing once the taste fetch lands", async () => {
    syncPatch.current = { topArtists: ["The Band"], topTracks: ["The Weight"], spotifyDisplayName: "Robbie" };
    renderConnect();

    const preparing = await screen.findByTestId("preparing");
    expect(preparing.dataset.search).toBe(`?next=${encodeURIComponent("/browse")}`);
    expect(preparing.dataset.gate).toBe("true");
    expect(sessionStorage.getItem(PREGEN_GATE_STORAGE_KEY)).toBe("1");
    expect(getStoredProfile()).toMatchObject({
      streamingService: "Spotify",
      topArtists: ["The Band"],
      spotifyDisplayName: "Robbie",
      calculatedTier: STORY_DEPTH,
    });
  });

  it("Apple Music: connecting finishes onboarding with no further choice", async () => {
    appleAuth.initiate.mockResolvedValue("music-user-token");
    appleAuth.taste.mockResolvedValue({
      topArtists: ["The Band"], topTracks: [], displayName: "", artistImages: {}, artistIds: {}, trackImages: [],
    });
    renderConnect();
    expect(screen.queryByText(TIER_COPY)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /apple music/i }));

    await screen.findByTestId("preparing");
    expect(getStoredProfile()).toMatchObject({ streamingService: "Apple Music", calculatedTier: STORY_DEPTH });
  });

  it("Apple Music: retry reads the library without authorizing a second time", async () => {
    appleAuth.initiate.mockResolvedValue("music-user-token");
    appleAuth.taste.mockResolvedValueOnce(null).mockResolvedValueOnce({
      topArtists: ["10cc"], topTracks: ["Donna — 10cc"], artistImages: {}, artistIds: {}, trackImages: [],
    });
    renderConnect();
    fireEvent.click(screen.getByRole("button", { name: /apple music/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByTestId("preparing");
    expect(appleAuth.initiate).toHaveBeenCalledOnce();
    expect(appleAuth.taste).toHaveBeenCalledTimes(2);
    expect(getStoredProfile()).toMatchObject({ streamingService: "Apple Music", topTracks: ["Donna — 10cc"] });
  });

  it("Apple Music: never offers Continue while a library read is unfinished", async () => {
    appleAuth.initiate.mockResolvedValue("music-user-token");
    appleAuth.taste.mockReturnValue(new Promise(() => {}));
    renderConnect();
    fireEvent.click(screen.getByRole("button", { name: /apple music/i }));
    await screen.findByText(/Reading your library/);
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByRole("button", { name: /Spotify/ })).toBeDisabled();
    expect(getStoredProfile()).toBeNull();
  });

  it("Apple Music with no library yet: explains, then Continue finishes onboarding", async () => {
    appleAuth.initiate.mockResolvedValue("music-user-token");
    appleAuth.taste.mockResolvedValue(null);
    renderConnect();

    fireEvent.click(screen.getByRole("button", { name: /apple music/i }));

    expect(await screen.findByText(/couldn't pull your Apple Music library/i)).toBeInTheDocument();
    expect(screen.queryByTestId("preparing")).toBeNull();
    expect(screen.queryByText(TIER_COPY)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByTestId("preparing");
    expect(getStoredProfile()).toMatchObject({ streamingService: "Apple Music", calculatedTier: STORY_DEPTH });
  });
});

describe("a profile stored with the old nerd tier", () => {
  function renderApp(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <PreGenGateProvider>
          <StoriesProvider>
            <ArtistUpdatesProvider>
              <Routes>
                <Route path="/preparing" element={<PreparingExperience />} />
                <Route path="/browse" element={<div data-testid="browse" />} />
                <Route path="/elsewhere" element={<div data-testid="elsewhere" />} />
              </Routes>
            </ArtistUpdatesProvider>
          </StoriesProvider>
        </PreGenGateProvider>
      </MemoryRouter>,
    );
  }

  it("skips the artist splash when no updates can arrive", async () => {
    localStorage.setItem("musicnerd_profile", JSON.stringify({ streamingService: "Apple Music" }));
    renderApp("/preparing");
    await screen.findByTestId("browse");
    expect(invokeMock.mock.calls.map(([fn]) => fn)).not.toContain("artist-updates");
  });

  it("reads back as the fixed depth", () => {
    localStorage.setItem("musicnerd_profile", JSON.stringify(storedNerdProfile));
    expect(getStoredProfile()?.calculatedTier).toBe("curious");
  });

  it("goes straight to warm-up on /preparing, and every generation request carries curious", async () => {
    localStorage.setItem("musicnerd_profile", JSON.stringify(storedNerdProfile));
    renderApp("/preparing");

    expect(screen.getByText("Setting up your music")).toBeInTheDocument();
    expect(screen.queryByText(TIER_COPY)).toBeNull();

    await waitFor(() => {
      const fns = invokeMock.mock.calls.map(([fn]) => fn);
      expect(fns).toContain("artist-updates");
      expect(fns).toContain("generate-nuggets");
    });
    for (const [, options] of invokeMock.mock.calls) {
      expect(options.body.tier).toBe("curious");
    }
    expect(sessionStorage.getItem(PREGEN_GATE_STORAGE_KEY)).toBe("1");
  });

  it("does not start pre-generation before sign-in has finished this session", async () => {
    localStorage.setItem("musicnerd_profile", JSON.stringify(storedNerdProfile));
    renderApp("/elsewhere");

    await screen.findByTestId("elsewhere");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
