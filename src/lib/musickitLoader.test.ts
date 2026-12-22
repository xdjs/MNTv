import { afterEach, expect, it, vi } from "vitest";
import { loadMusicKitSDK, _resetMusicKitLoaderForTests } from "./musickitLoader";

const script = () => document.querySelector<HTMLScriptElement>("script[src*='musickit.js']");
afterEach(() => {
  _resetMusicKitLoaderForTests();
  script()?.remove();
  vi.useRealTimers();
});

it.each(["error", "timeout"])("retries with a real new request after %s", async cause => {
  vi.useFakeTimers();
  const first = loadMusicKitSDK();
  const failed = script();
  expect(failed).not.toBeNull();
  expect(loadMusicKitSDK()).toBe(first);
  if (cause === "error") failed!.dispatchEvent(new Event("error"));
  else vi.advanceTimersByTime(16000);
  await expect(first).rejects.toThrow();
  const second = loadMusicKitSDK();
  expect(script()).not.toBe(failed);
  document.dispatchEvent(new Event("musickitloaded"));
  await expect(second).resolves.toBeUndefined();
});
