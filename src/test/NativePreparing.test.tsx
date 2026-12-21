import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import NativePreparing from "@/components/native/NativePreparing";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("NativePreparing", () => {
  it("holds while the rail loads, offers Jump in after 3 seconds, and gives up at 45", () => {
    const onDone = vi.fn();
    render(<NativePreparing status="loading" onDone={onDone} />);
    expect(screen.getByTestId("preparing")).toHaveTextContent("Tuning into your top artists");
    expect(screen.queryByText("Jump in")).toBeNull();
    wait(3200);
    fireEvent.click(screen.getByText("Jump in"));
    expect(onDone).toHaveBeenCalledTimes(1);
    onDone.mockClear();
    wait(42_000);
    expect(onDone).toHaveBeenCalled();
  });

  it("ends as soon as the first artist is ready, or the rail has nothing", () => {
    for (const status of ["ready", "empty"] as const) {
      const onDone = vi.fn();
      const { unmount } = render(<NativePreparing status={status} onDone={onDone} />);
      expect(onDone).toHaveBeenCalled();
      unmount();
    }
  });

  it("does not hold a listener whose music app gave it nothing to prepare", () => {
    const onDone = vi.fn();
    render(<NativePreparing onDone={onDone} />);
    wait(7000);
    expect(onDone).not.toHaveBeenCalled();
    wait(1400);
    expect(onDone).toHaveBeenCalled();
  });
});
