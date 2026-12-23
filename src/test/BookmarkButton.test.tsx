import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi, beforeEach } from "vitest";
import { BookmarkButton } from "@/components/BookmarkButton";
import { storyCards } from "@/lib/stories/storyCards";

const state = vi.hoisted(() => ({ signedIn: true, toggle: vi.fn(), isBookmarked: vi.fn() }));
vi.mock("@/hooks/useBookmarks", () => ({ useBookmarks: () => state }));
vi.mock("@/lib/stories/reader", async load => ({
  ...await load<typeof import("@/lib/stories/reader")>(), SHARED_STORIES: true, STAGING_STORIES: false,
}));

const id = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const request = { credit: { provider: "deezer" as const, id: "234", name: "Oasis" }, track: "Live Forever" };
const { sources, nuggets } = storyCards("test", [{ id, kind: "artist", headline: "Title",
  text: "Body", source: { url: "https://example.org" }, imageUrl: undefined }], request);
const props = { activeNugget: nuggets[0], activeSource: sources.get(id), artist: "Oasis", trackTitle: "Live Forever" };

beforeEach(() => { state.toggle.mockClear(); sessionStorage.clear(); });

it("persists the same source used to look up the heart when signed in", () => {
  state.signedIn = true;
  render(<BookmarkButton {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Save nugget" }));
  expect(state.isBookmarked).toHaveBeenCalledWith("Title", "test", "artist", props.activeSource);
  expect(state.toggle).toHaveBeenCalledWith(expect.objectContaining({ source: props.activeSource }));
});

it("stores only a session ID on a signed out device", () => {
  state.signedIn = false;
  render(<BookmarkButton {...props} />);
  fireEvent.click(screen.getByText("Save this session"));
  expect(screen.getByText("Saved this session")).toBeInTheDocument();
  expect(state.toggle).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toMatch(/Body|Title/);
});
