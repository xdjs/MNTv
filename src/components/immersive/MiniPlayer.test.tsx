import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MiniPlayer from "./MiniPlayer";

it("only offers an explicit handoff when following another Spotify device", () => {
  const onToggle = vi.fn();
  const controls = {
    artUrl: "", trackTitle: "Song", artist: "Artist", isPlaying: false, progress: 30, duration: 100,
    onToggle, onSeek: vi.fn(), onPrev: vi.fn(), onNext: vi.fn(),
  };
  const { rerender } = render(<MiniPlayer {...controls} deviceName="Living Room" />);
  expect(screen.getByText(/Living Room/)).toBeInTheDocument();
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Play here instead" }));
  expect(onToggle).toHaveBeenCalledTimes(1);
  rerender(<MiniPlayer {...controls} isPlaying />);
  expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Next track" })).toBeEnabled();
  expect(screen.queryByText(/Living Room/)).toBeNull();
});
