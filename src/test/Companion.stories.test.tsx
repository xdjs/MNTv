import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Companion from "@/pages/Companion";
import { storyLink } from "@/lib/stories/storyLink";
import { readStories } from "@/lib/stories/reader";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/hooks/useMusicNerdState", () => ({ useUserProfile: () => ({}) }));
vi.mock("@/hooks/useArtistImage", () => ({ useArtistImage: () => "" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/lib/stories/reader", async load => ({
  ...await load<typeof import("@/lib/stories/reader")>(), SHARED_STORIES: true, readStories: vi.fn(),
}));

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const request = { credit: { provider: "deezer", id: "432", name: "Oasis" }, track: "Live Forever" };
const path = storyLink({ storyRef: { id, request } })!;
const row = { id, kind: "artist" as const, headline: "The selected one", text: "New text",
  imageUrl: undefined, source: { url: "https://source.org/" } };
function openLink(location = path) {
  render(<MemoryRouter initialEntries={[location]}>
    <Routes><Route path="/companion/:trackId" element={<Companion />} /></Routes>
  </MemoryRouter>);
}
afterEach(() => {
  cleanup();
  expect(invoke).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

it("shows the exact story first from a shared QR link, even for another category", async () => {
  vi.mocked(readStories).mockResolvedValueOnce({ stories: [
    { ...row, id: "other", headline: "Song fact", kind: "track" }, row,
  ], generating: false });
  openLink();
  expect(await screen.findByText(row.headline)).toBeInTheDocument();
  expect(screen.getByText("Live Forever")).toBeInTheDocument();
  expect(screen.getAllByRole("link")[0]).toHaveAttribute("href", row.source.url);
  expect(document.body.textContent!.indexOf(row.headline)).toBeLessThan(document.body.textContent!.indexOf("Song fact"));
  expect(readStories).toHaveBeenCalledWith(request, expect.any(AbortSignal));
});

it("says a withdrawn card is unavailable instead of displaying a substitute", async () => {
  vi.mocked(readStories).mockResolvedValueOnce({ stories: [{ ...row, id: "other" }], generating: true });
  openLink();
  expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
  expect(screen.queryByText("New text")).toBeNull();
});

it("does not turn a malformed story reference into a legacy generation request", () => {
  openLink("/companion/stories#s=malformed");
  expect(screen.getByText(/Track not found/)).toBeInTheDocument();
  expect(readStories).not.toHaveBeenCalled();
});
