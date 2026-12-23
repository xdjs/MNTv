import { expect, it, vi } from "vitest";
import type { StoryFeed } from "./reader";
import { followSharedSong } from "./followSharedSong";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));

it.each([true, false])("follows the lead's own coverage flag (%s), even with a named artist card", async leadUncovered => {
  const submit = vi.fn().mockResolvedValueOnce("queued").mockResolvedValue("covered");
  const refresh = vi.fn();
  const gap = { artistId: "a", refresh, about: { track: "Song", song: "x".repeat(22) } };
  const shared = { artistId: "a", refresh, song: gap.about.song, uncovered: [] };
  const initial = { gap, shared, stories: [], generating: false };
  refresh.mockResolvedValue({
    stories: [{ kind: "artist", id: "card", about: "Lead" }], generating: false,
    shared: { ...shared, leadUncovered },
  });
  await followSharedSong(initial as StoryFeed, new AbortController().signal, vi.fn(),
    { attempted: new Set(), songs: new Map(), linked: new Set() }, submit);
  expect(submit).toHaveBeenCalledTimes(leadUncovered ? 2 : 1);
});
