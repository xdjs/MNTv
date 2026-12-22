import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { useUserProfile } from "@/hooks/useMusicNerdState";
import { setPrivyAuth, getPrivyAuth } from "@/lib/native/privyStore";
import { saveChosenService } from "@/lib/native/useNativeMusic";
import { setSkippedLogin } from "@/lib/native/service";
import NativeHome from "./NativeHome";

const auth = vi.hoisted(() => ({ loading: false, session: {} as object | null, user: null }));
const start = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/lib/ensureSupabaseSession", () => ({ ensureSupabaseSession: start }));
vi.mock("@/lib/stories/reader", () => ({ STAGING_STORIES: true, SHARED_STORIES: true }));
const build = vi.hoisted(() => ({ internal: false }));
vi.mock("@/lib/stories/buildKind", () => ({ PUBLIC_BUILD: false, get INTERNAL_BUILD() { return build.internal; } }));
vi.mock("@/lib/native/spotifyRemote", () => ({ isNativeApp: () => true, disconnectSpotifyRemote: vi.fn() }));
vi.mock("@/lib/native/useMusicNerdPhoto", () => ({ useMusicNerdPhoto: () => ({ url: null }) }));
vi.mock("@/lib/stories/homeStories", () => ({ homeStories: async () => [] }));
vi.mock("@/components/SearchOverlay", () => ({ default: () => null }));
const playing = vi.hoisted(() => ({ nowPlaying: undefined as object | undefined, toggle: vi.fn() }));
vi.mock("@/lib/native/useNativeMusic", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/native/useNativeMusic")>(),
  useNativeMusic: (service: string) => ({ ...playing, sections: service ? [{
    title: "Recent " + service, items: [{ title: "Humming", subtitle: "Turnover", uri: "apple:song:1493926984" }],
  }] : [] }),
}));

function State() {
  const { profile } = useUserProfile();
  const { pathname } = useLocation();
  return <output>{profile?.streamingService}{decodeURIComponent(pathname)}</output>;
}
const renderHome = () => {
  setPrivyAuth({ ...getPrivyAuth(), ready: true, authenticated: false });
  render(<MemoryRouter><NativeHome /><State /></MemoryRouter>);
};
const tap = async (name: RegExp) => {
  const button = await screen.findByRole("button", { name }, { timeout: 2500 });
  await act(async () => { fireEvent.click(button); });
};

afterEach(() => {
  cleanup();
  setSkippedLogin(false);
  localStorage.clear();
  sessionStorage.clear();
  auth.session = {};
  start.mockClear();
  build.internal = false;
  playing.nowPlaying = undefined;
  playing.toggle.mockClear();
});

it("keeps the original welcome and service picker, then uses the same service in Home and Listen", async () => {
  renderHome();
  await waitFor(() => expect(screen.getByText("Log in")).toBeVisible());
  expect(screen.queryByText(/Recent/)).toBeNull();
  await tap(/Not now/);
  await tap(/^Apple Music$/);
  await waitFor(() => expect(screen.getByText("Recent Apple Music")).toBeVisible(), { timeout: 2400 });
  await tap(/^Profile$/);
  expect(screen.queryByText(/How deep/)).toBeNull();
  await tap(/^Spotify$/);
  expect(screen.getByText("Recent Spotify")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Spotify/");
  await tap(/Dizzy On the Comedown/);
  expect(screen.getByRole("status")).toHaveTextContent("spotify:track:3vkj94FiLgUz3ysZcmIXPx");
});

it("restores a returning listener's service and allows opening their own music", async () => {
  saveChosenService("Apple Music");
  renderHome();
  act(() => setPrivyAuth({ ...getPrivyAuth(), authenticated: true, email: "test@example.org" }));
  await tap(/Humming/);
  expect(screen.getByRole("status")).toHaveTextContent("Apple Music/listen/real::Turnover::Humming");
});

it("waits for a session before revealing protected actions and retries a failed connection", async () => {
  auth.session = null;
  start.mockRejectedValueOnce(new Error("Offline"));
  saveChosenService("Spotify");
  renderHome();
  expect(start).not.toHaveBeenCalled();
  await tap(/Not now/);
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("Search a song or artist")).toBeNull();
  await tap(/Try again/);
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
});

it("returns to Welcome when a guest signs in from Profile and later logs out", async () => {
  setSkippedLogin(true);
  saveChosenService("Spotify");
  renderHome();
  const logout = vi.fn(async () => setPrivyAuth({ ...getPrivyAuth(), authenticated: false, email: null }));
  act(() => setPrivyAuth({ ...getPrivyAuth(), authenticated: true, email: "test@example.org", logout }));
  await tap(/^Profile$/);
  expect(await screen.findByText("test@example.org")).toBeInTheDocument();
  await tap(/^Log out$/);
  expect(logout).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem("mntv.loginSkipped")).toBeNull();
  expect(await screen.findByText("Not now", {}, { timeout: 2000 })).toBeInTheDocument();
});

it("offers the API switch in Profile in the internal build only", async () => {
  setSkippedLogin(true);
  saveChosenService("Spotify");
  renderHome();
  await tap(/^Profile$/);
  expect(screen.getByText("Music service")).toBeVisible();
  expect(screen.queryByText("API environment")).toBeNull();
  cleanup();

  build.internal = true;
  renderHome();
  await tap(/^Profile$/);
  expect(screen.getByText("Staging · musicnerd-api-staging.vercel.app · Playback can request research")).toBeVisible();
});

it("resumes a paused song when it is picked from a row, leaves a playing one alone, and has no now-playing card", async () => {
  saveChosenService("Apple Music");
  setSkippedLogin(true);
  const song = { artist: "Turnover", title: "Humming", album: "Peripheral Vision", uri: "apple:song:1493926984" };
  playing.nowPlaying = { ...song, isPaused: true };
  renderHome();
  expect(screen.queryByText(/The story/)).toBeNull();
  expect(screen.queryByText(/Pick up where you left off/)).toBeNull();
  await tap(/Humming/);
  expect(playing.toggle).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status").textContent).toContain("/listen/");
  cleanup();
  playing.toggle.mockClear();
  playing.nowPlaying = { ...song, isPaused: false };
  renderHome();
  await tap(/Humming/);
  expect(playing.toggle).not.toHaveBeenCalled();
});
