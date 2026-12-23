import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({ home: vi.fn() }));
vi.mock("@/lib/stories/homeStories", () => ({ homeStories: m.home }));
vi.mock("@/hooks/useStoriesEnvironment", () => ({ useStoriesEnvironment: () => "staging" }));
vi.mock("@/lib/stories/reader", () => ({
  storySource: (story: { source: { url: string } }) => ({ url: story.source.url, publisher: "billboard.com" }),
}));
const release = {
  kind: "collab", headline: 'Kygo teamed up with Miguel on "Remind Me to Forget"', text: "Dropped this week.",
  imageUrl: "https://img.example/r.jpg", url: "https://music.apple.com/us/album/9",
  song: { title: "Remind Me to Forget", subtitle: "Kygo & Miguel", uri: "apple:album:9" },
};
const { default: HomeStoriesRail } = await import("@/components/native/HomeStoriesRail");

const song = { title: "Remind Me to Forget", subtitle: "Kygo & Miguel", uri: "apple:song:1" };
const story = {
  id: "s1", kind: "artist", headline: "Kygo’s label signed him without hearing his original music",
  text: "He had posted remixes online.", imageUrl: "https://img.example/a.jpg",
  source: { url: "https://www.billboard.com/kygo", title: null },
};

beforeEach(() => { m.home.mockReset(); });

describe("HomeStoriesRail", () => {
  it("shows nothing until an artist has saved stories", async () => {
    m.home.mockResolvedValue([]);
    const { container } = render(<HomeStoriesRail songs={[song]} onPlay={vi.fn()} />);
    await waitFor(() => expect(m.home).toHaveBeenCalled());
    expect(m.home.mock.calls[0][4]).toBe(false);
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

  it("shows a release card first, playing the release, and counts artists while loading", async () => {
    let finish: (artists: unknown[]) => void = () => {};
    m.home.mockImplementation((_songs, _signal, _apple, onProgress) => {
      onProgress({ artists: [], done: 0, total: 2 });
      return new Promise(resolve => { finish = resolve; });
    });
    const onPlay = vi.fn();
    render(<HomeStoriesRail songs={[song]} apple onPlay={onPlay} />);
    expect(await screen.findByRole("status")).toHaveTextContent("0 of 2 ready");
    finish([{ name: "Kygo", song, release, stories: [story] }]);
    fireEvent.click(await screen.findByText(release.headline));
    expect(screen.getByRole("link", { name: /Source: Apple Music/ })).toHaveAttribute("href", release.url);
    fireEvent.click(screen.getByRole("button", { name: /Play Remind Me to Forget/ }));
    expect(onPlay).toHaveBeenCalledWith(release.song);
    expect(screen.queryByRole("status")).toBeNull();
    expect(m.home.mock.calls[0][2]).toBe(true);
  });
});
