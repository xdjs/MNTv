import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ImmersiveNuggetView from "@/components/immersive/ImmersiveNuggetView";

const player = vi.hoisted(() => ({
  isPlaying: true, currentTime: 85, duration: 165, toggle: vi.fn(), seek: vi.fn(),
}));
vi.mock("framer-motion", async () =>
  (await import("./helpers/framerMotionMock")).makeFramerMotionMock());
vi.mock("@/lib/native/spotifyRemote", () => ({ isNativeApp: () => true }));
vi.mock("@/contexts/PlayerContext", () => ({ usePlayer: () => player }));
vi.mock("@/hooks/useAccentColor", () => ({ extractDominantHsl: async () => '200 40% 40%' }));
vi.mock("@/hooks/useBookmarks", () => ({ useBookmarks: () => ({ bookmarks: [], signedIn: false }) }));

const props = {
  nuggets: [], sources: new Map(), trackTitle: "Donna", artist: "10cc",
  coverArtUrl: "", onClose: vi.fn(), spotifyAlbumArt: "https://example.com/previous.png",
};

it("never pairs a new selection with the last player's art, time or transport state", () => {
  const view = render(<ImmersiveNuggetView {...props} pendingSelection />);
  expect(screen.getByText("Donna")).toBeInTheDocument();
  expect(screen.queryByText(/1:2[45] \/ 2:45/)).toBeNull();
  expect(view.container.querySelector('img[src*="previous.png"]')).toBeNull();
  expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
  player.currentTime = 1;
  player.duration = 176;
  view.rerender(<ImmersiveNuggetView {...props} pendingSelection={false} spotifyAlbumArt="" />);
  expect(screen.getByText("0:01 / 2:56")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(player.toggle).toHaveBeenCalledOnce();
});

it("lets a listener retry a failed Spotify handoff without seeking or toggling the old song", () => {
  const retry = vi.fn();
  render(<ImmersiveNuggetView {...props} pendingSelection retryPlayback={retry} />);
  const play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeEnabled();
  fireEvent.click(play);
  expect(retry).toHaveBeenCalledOnce();
  expect(player.seek).not.toHaveBeenCalled();
});
