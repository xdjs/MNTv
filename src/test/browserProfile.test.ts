import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUserProfile, getStoredProfile, applyTastePatch } from "@/hooks/useMusicNerdState";
import { useBackgroundTasteRefresh } from "@/hooks/useBackgroundTasteRefresh";
import { bridgeSpotifyProviderTokens, readStoredSpotifyToken, SPOTIFY_STORAGE_KEY } from "@/lib/spotifyTokenStore";
import type { Session } from "@supabase/supabase-js";

const fake = vi.hoisted(() => ({
  auth: vi.fn(), getSession: vi.fn(), read: vi.fn(), write: vi.fn(), fetchTaste: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: fake.auth }));
vi.mock("@/hooks/useSpotifyAuth", () => ({ fetchSpotifyTaste: fake.fetchTaste }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: fake.getSession },
    from: () => ({
      select() { return this; }, eq() { return this; }, abortSignal() { return this; },
      maybeSingle: fake.read, upsert: fake.write,
    }),
  },
}));

const spotify = { id: "one", app_metadata: { provider: "spotify" } };
const guest = { id: "two", is_anonymous: true, app_metadata: {} };
const appleProfile = { streamingService: "Apple Music", topArtists: ["Earlier"], artistImages: { Earlier: "art" } };
const oldApple = { streaming_service: "Apple Music", music_taste: { apple: appleProfile } };
const currentSpotify = { streaming_service: "Spotify", music_taste: { spotify: { topArtists: ["10cc"] } } };
const key = "musicnerd_profile";
const seed = (value: object) => localStorage.setItem(key, JSON.stringify(value));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  fake.auth.mockReturnValue({ user: spotify, loading: false });
  fake.read.mockResolvedValue({ data: null });
  fake.write.mockResolvedValue({ error: null });
});
afterEach(() => localStorage.clear());

describe("browser account binding", () => {
  it("ignores stale local and remote Apple profiles on a Spotify callback", async () => {
    seed(appleProfile);
    fake.read.mockResolvedValue({ data: oldApple });
    const { result } = renderHook(() => useUserProfile());
    expect(result.current.profile).toBeNull();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBeNull();
    expect(fake.write).not.toHaveBeenCalled();
  });

  it("hydrates only the active service, including after an unbound legacy cache", async () => {
    seed({ ...appleProfile, lastFmUsername: "earlier" });
    fake.read.mockResolvedValue({ data: currentSpotify });
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.profile?.topArtists).toEqual(["10cc"]));
    expect(result.current.profile?.streamingService).toBe("Spotify");
    expect(result.current.profile?.lastFmUsername).toBeUndefined();
    expect(result.current.profile?.artistImages).toBeUndefined();
    expect(getStoredProfile()?.ownerId).toEqual(spotify.id);
  });

  it("shares concurrent reads for the same user and drops the result after completion", async () => {
    fake.read.mockResolvedValue({ data: currentSpotify });
    const first = renderHook(() => useUserProfile());
    const second = renderHook(() => useUserProfile());
    await waitFor(() => expect(first.result.current.profile?.streamingService).toBe("Spotify"));
    expect(second.result.current.profile?.streamingService).toBe("Spotify");
    expect(fake.read).toHaveBeenCalledOnce();
    renderHook(() => useUserProfile());
    await waitFor(() => expect(fake.read).toHaveBeenCalledTimes(2));
  });

  it("does not open a different listener's cache for the same service", async () => {
    seed({ ...appleProfile, streamingService: "Spotify", ownerId: "someone-else" });
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBeNull();
  });

  it("rejects an already mixed cache even if the service label matches", async () => {
    fake.auth.mockReturnValue({ user: guest });
    seed({ ...appleProfile, ownerId: guest.id, trackImages: [{ uri: "spotify:track:old" }] });
    const { result } = renderHook(() => useUserProfile());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.profile).toBeNull();
  });

  it("keeps a freshly saved profile without art when a slower database read resolves", async () => {
    let resolve!: (row: unknown) => void;
    fake.read.mockReturnValue(new Promise(done => { resolve = done; }));
    const { result } = renderHook(() => useUserProfile());
    await act(async () => {
      await result.current.saveProfile({ streamingService: "Spotify", calculatedTier: "curious", topArtists: ["New"] });
      resolve({ data: currentSpotify });
    });
    expect(result.current.profile?.topArtists).toEqual(["New"]);
    expect(fake.write).toHaveBeenCalledOnce();
  });

  it("ignores a previous account's read even if that cache was empty", async () => {
    let resolve!: (row: unknown) => void;
    fake.read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const { result, rerender } = renderHook(() => useUserProfile());
    fake.auth.mockReturnValue({ user: guest });
    rerender();
    await act(async () => resolve({ data: currentSpotify }));
    expect(result.current.profile).toBeNull();
    expect(getStoredProfile()).toBeNull();
  });

  it("does not clear saved taste when continuing without a library", async () => {
    fake.auth.mockReturnValue({ user: guest });
    const { result } = renderHook(() => useUserProfile());
    await act(async () => result.current.saveProfile({ streamingService: "Apple Music", calculatedTier: "curious" }));
    expect(fake.write.mock.calls[0][0]).not.toHaveProperty("music_taste");
    expect(getStoredProfile()?.ownerId).toBe(guest.id);
  });

  it("cannot apply late Spotify results to a different service or account", async () => {
    seed({ ...appleProfile, ownerId: spotify.id });
    expect(await applyTastePatch({ topArtists: ["10cc"] }, spotify.id)).toBe(false);
    seed({ streamingService: "Spotify", ownerId: "someone-else" });
    expect(await applyTastePatch({ topArtists: ["10cc"] }, spotify.id)).toBe(false);
    expect(fake.write).not.toHaveBeenCalled();
  });

  it("waits for the Spotify account before refreshing and only writes Spotify", async () => {
    seed(appleProfile);
    fake.read.mockResolvedValue({ data: currentSpotify });
    fake.getSession.mockResolvedValue({ data: { session: { user: spotify, provider_token: "fresh" } } });
    fake.fetchTaste.mockResolvedValue({ topArtists: ["Updated"] });
    renderHook(() => useBackgroundTasteRefresh());
    expect(fake.getSession).not.toHaveBeenCalled();
    await waitFor(() => expect(fake.write).toHaveBeenCalledOnce());
    expect(fake.write.mock.calls[0][0]).toMatchObject({
      user_id: "one", streaming_service: "Spotify", music_taste: { spotify: { topArtists: ["Updated"] } },
    });
    expect(fake.write.mock.calls[0][0].music_taste).not.toHaveProperty("apple");
  });

  it("refuses a mismatched profile save, including during a failed provider switch", async () => {
    const { result } = renderHook(() => useUserProfile());
    await act(async () => result.current.saveProfile({ streamingService: "Apple Music", calculatedTier: "curious" }));
    expect(getStoredProfile()).toBeNull();
    expect(fake.write).not.toHaveBeenCalled();
  });

  it("prefers fresh Spotify consent over a previous user's longer-lived player token", () => {
    localStorage.setItem(SPOTIFY_STORAGE_KEY, JSON.stringify({ ownerId: "other", accessToken: "old", expiresAt: Date.now() + 7200_000 }));
    bridgeSpotifyProviderTokens({ user: spotify, provider_token: "new", provider_refresh_token: "new-refresh" } as Session);
    expect(readStoredSpotifyToken()).toMatchObject({ ownerId: "one", accessToken: "new" });
  });

  it("clears another user's player even when the new session lacks provider credentials", () => {
    localStorage.setItem(SPOTIFY_STORAGE_KEY, JSON.stringify({ ownerId: "other", accessToken: "old" }));
    bridgeSpotifyProviderTokens({ user: spotify } as Session);
    expect(readStoredSpotifyToken()).toBeNull();
  });
});
