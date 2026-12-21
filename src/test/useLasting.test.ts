import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLasting } from "@/hooks/useLasting";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useLasting", () => {
  it("ignores a state that blinks on between two songs, and reports one that lasts", () => {
    const { result, rerender } = renderHook(({ on }) => useLasting(on, 4000), { initialProps: { on: false } });
    rerender({ on: true });
    act(() => { vi.advanceTimersByTime(1500); });
    expect(result.current).toBe(false);
    // The next song arrives: it never counted as silence.
    rerender({ on: false });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current).toBe(false);
    // Nothing is playing, and stays that way.
    rerender({ on: true });
    act(() => { vi.advanceTimersByTime(4000); });
    expect(result.current).toBe(true);
    rerender({ on: false });
    expect(result.current).toBe(false);
  });
});
