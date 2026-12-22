import { expect, it } from "vitest";
import type { Nugget } from "@/mock/types";
import { keepReading } from "./keepReading";

const story = (id: string, trackId = "track") => ({ id, trackId, text: id }) as Nugget;
const open = story("open"), updated = { ...open, text: "revised" };

it("keeps the expanded card and refreshes the timeline with only live text", () => {
  const previous = new Set(["removed", "past", "open"]);
  const result = keepReading([story("past"), updated, story("new")], open, open, previous);
  expect(result?.detail).toBe(updated);
  expect(result?.seen).toEqual(new Set(["past", "open"]));
  expect(result?.past).toEqual(new Map([["past", story("past")]]));
  expect(previous.size).toBe(3);
});

it("resets for a new recording, even if an artist card is shared", () => {
  expect(keepReading([story("open", "another")], open, open, new Set())).toBeUndefined();
  expect(keepReading([], open, open, new Set())).toBeUndefined();
  expect(keepReading([open], open, story("gone"), new Set())?.detail).toBeNull();
});
