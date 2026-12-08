import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import MiniPlayer from "@/components/immersive/MiniPlayer";

const base = { artUrl: "", trackTitle: "KILL EM", artist: "jnthn, Pete Rango", isPlaying: true, onToggle: () => {}, onSeek: () => {} };

describe("immersive MiniPlayer time", () => {
  it("shows elapsed and total time", () => {
    render(<MiniPlayer {...base} progress={(50 / 151) * 100} duration={151} />);
    expect(screen.getByText("0:50 / 2:31")).toBeInTheDocument();
  });

  it("shows no time until the duration is known", () => {
    render(<MiniPlayer {...base} progress={0} duration={0} />);
    expect(screen.queryByText(/\d:\d\d \/ /)).toBeNull();
  });
});
