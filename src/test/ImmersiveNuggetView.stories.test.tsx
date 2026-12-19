import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Nugget, Source } from "@/mock/types";

vi.mock("framer-motion", async () =>
  (await import("./helpers/framerMotionMock")).makeFramerMotionMock());
vi.mock("@/lib/stories/reader", async (original) => ({
  ...(await original<typeof import("@/lib/stories/reader")>()),
  STAGING_STORIES: true,
}));
vi.mock("@/contexts/PlayerContext", () => ({
  usePlayer: () => ({ isPlaying: true, currentTime: 0, duration: 200, toggle: vi.fn(), seek: vi.fn() }),
}));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/lib/ensureSupabaseSession", () => ({
  ensureSupabaseSession: async () => ({ access_token: "t" }),
}));
vi.mock("@/hooks/useBookmarks", () => ({
  useBookmarks: () => ({
    bookmarks: [], loading: false, signedIn: true, isBookmarked: () => false,
    findBookmark: () => undefined, toggle: vi.fn(), adding: false, removing: false,
  }),
}));

import ImmersiveNuggetView from "@/components/immersive/ImmersiveNuggetView";

const SOURCE: Source = {
  id: "src-1", type: "article", title: "Interview", publisher: "uncut.co.uk",
  url: "https://uncut.co.uk/example",
};
const STORY: Nugget = {
  id: "n-1", trackId: "story", timestampSec: 0, durationMs: 7000,
  headline: "Sade used a tape trick for the sax solo.",
  text: "The tape was slowed so a lower note could be played, then sped up.",
  kind: "artist", sourceId: "src-1",
};

beforeEach(() => invoke.mockReset().mockResolvedValue({ data: null, error: null }));

describe("ImmersiveNuggetView — a Music Nerd story", () => {
  it("names the source as a text link, not a button", () => {
    render(<ImmersiveNuggetView nuggets={[STORY]} sources={new Map([["src-1", SOURCE]])}
      coverArtUrl="" trackTitle="Smooth Operator" artist="Sade" onClose={() => {}} isFresh />);
    const link = screen.getByRole("link", { name: /source: uncut\.co\.uk/i });
    expect(link.getAttribute("href")).toBe("https://uncut.co.uk/example");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(screen.queryByRole("link", { name: /view source/i })).toBeNull();
  });

  it("asks for more about the story instead of opening its source", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ImmersiveNuggetView nuggets={[STORY]} sources={new Map([["src-1", SOURCE]])}
      coverArtUrl="" trackTitle="Smooth Operator" artist="Sade" onClose={() => {}} isFresh />);
    fireEvent.click(screen.getByRole("button", { name: /^tell me more$/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke.mock.calls[0][0]).toBe("generate-nuggets");
    expect(invoke.mock.calls[0][1].body).toMatchObject({
      deepDive: true, artist: "Sade", sourceUrl: "https://uncut.co.uk/example",
    });
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
});
