import { it, expect } from "vitest";
import { applePlaybackErrorMessage } from "@/lib/engines/applePlaybackErrorMessage";

it("explains a restricted explicit song", () => {
  expect(applePlaybackErrorMessage({ errorCode: "CONTENT_RESTRICTED" })).toMatch(/explicit/);
});

it("falls back to a generic message", () => {
  expect(applePlaybackErrorMessage(new Error("boom"))).toMatch(/couldn't play/);
  expect(applePlaybackErrorMessage(null)).toMatch(/couldn't play/);
});
