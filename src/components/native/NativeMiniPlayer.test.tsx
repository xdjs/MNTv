import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setPlayerGateOpen } from "@/lib/native/playerGate";
import { useNativeMusic } from "@/lib/native/useNativeMusic";
import NativeMiniPlayer from "./NativeMiniPlayer";

vi.mock("@/lib/native/useNativeMusic", () => ({
  useChosenService: () => "Apple Music",
  useNativeMusic: vi.fn(() => ({
    nowPlaying: { title: "Humming", artist: "Turnover", uri: "apple:song:1493926984", isPaused: true },
  })),
}));
vi.mock("./FloatingPlayer", () => ({
  default: ({ onOpen }: { onOpen: () => void }) => <button onClick={onOpen}>Play</button>,
}));

afterEach(() => { cleanup(); setPlayerGateOpen(false); vi.clearAllMocks(); });

it("doesn't connect to the selected music app behind the welcome screen", () => {
  render(<MemoryRouter><NativeMiniPlayer /></MemoryRouter>);
  expect(useNativeMusic).not.toHaveBeenCalled();
  expect(screen.queryByRole("button")).toBeNull();
});

it("hands off controls immediately when reopening a paused song", () => {
  setPlayerGateOpen(true);
  render(
    <MemoryRouter>
      <NativeMiniPlayer />
      <Routes>
        <Route path="/" element={null} />
        <Route path="/listen/*" element={<button>Play</button>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  expect(screen.getAllByRole("button", { name: "Play" })).toHaveLength(1);
});
