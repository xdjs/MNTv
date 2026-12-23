import { expect, it, vi } from "vitest";
import type { StoryFeed } from "./reader";
import { followSongGap } from "./followSongGap";

const makeFeed = (song = "a".repeat(22)) => {
  const refresh = vi.fn();
  const feed: StoryFeed = {
    stories: [{ id: "artist", headline: "Artist", text: "Story", kind: "artist", source: { url: "https://example.org" } }],
    generating: false, songGap: { artistId: "artist", title: "Song", song, refresh },
  };
  refresh.mockResolvedValue(feed);
  return { feed, refresh };
};
const signal = new AbortController().signal;

it("does not resubmit for every return to a tab after a lost response", async () => {
  const { feed, refresh } = makeFeed();
  const submit = vi.fn().mockRejectedValue(Error("network"));
  const session = new Set<string>();
  for (let i = 0; i < 3; i++) await followSongGap(feed, signal, vi.fn(), session, submit);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  await followSongGap(makeFeed("b".repeat(22)).feed, signal, vi.fn(), session, submit);
  expect(submit).toHaveBeenCalledTimes(2);
  await followSongGap(feed, signal, vi.fn(), new Set(), submit);
  expect(submit).toHaveBeenCalledTimes(3);
});

it("reserves the song while submitting, including across a page hide", async () => {
  const { feed, refresh } = makeFeed();
  const submit = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue("covered");
  const session = new Set<string>(), page = new AbortController(), show = vi.fn();
  const pending = followSongGap(feed, page.signal, show, session, submit);
  await followSongGap(feed, signal, show, session, submit);
  page.abort();
  await pending;
  await followSongGap(feed, signal, show, session, submit);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
});

it("can join a live song job after the interrupted request", async () => {
  vi.useFakeTimers();
  try {
    const { feed, refresh } = makeFeed();
    const session = new Set<string>(), page = new AbortController(), show = vi.fn();
    const submit = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue("disabled");
    const pending = followSongGap(feed, page.signal, show, session, submit);
    page.abort();
    await pending;
    const joined = followSongGap({ ...feed, generating: true }, signal, show, session, submit);
    await vi.advanceTimersByTimeAsync(5000);
    await joined;
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(show.mock.lastCall?.[0].stories).toEqual(feed.stories);
    expect(submit).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
