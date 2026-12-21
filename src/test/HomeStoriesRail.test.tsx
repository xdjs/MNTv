import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({ home: vi.fn() }));
vi.mock("@/lib/stories/homeStories", () => ({ homeStories: m.home }));
vi.mock("@/hooks/useStoriesEnvironment", () => ({ useStoriesEnvironment: () => "staging" }));
vi.mock("@/lib/stories/reader", () => ({
  storySource: (story: { source: { url: string } }) => ({ url: story.source.url, publisher: "billboard.com" }),
}));
const { default: HomeStoriesRail } = await import("@/components/native/HomeStoriesRail");

const song = { title: "Remind Me to Forget", subtitle: "Kygo & Miguel", uri: "apple:song:1" };
const story = {
  id: "s1", kind: "artist", headline: "Kygo’s label signed him without hearing his original music",
  text: "He had posted remixes online.", imageUrl: "https://img.example/a.jpg",
  source: { url: "https://www.billboard.com/kygo", title: null },
};

beforeEach(() => m.home.mockReset());

describe("HomeStoriesRail", () => {
  it("shows nothing until an artist has saved stories", async () => {
    m.home.mockResolvedValue([]);
    const { container } = render(<HomeStoriesRail songs={[song]} onPlay={vi.fn()} />);
    await waitFor(() => expect(m.home).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("opens a story to read with its source, then plays the artist's song", async () => {
    m.home.mockResolvedValue([{ name: "Kygo", song, stories: [story] }]);
    const onPlay = vi.fn();
    render(<HomeStoriesRail songs={[song]} onPlay={onPlay} />);
    fireEvent.click(await screen.findByText(story.headline));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("He had posted remixes online.");
    expect(screen.getByRole("link", { name: /Source: billboard.com/ })).toHaveAttribute("href", story.source.url);
    fireEvent.click(screen.getByRole("button", { name: /Play Remind Me to Forget/ }));
    expect(onPlay).toHaveBeenCalledWith(song);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
