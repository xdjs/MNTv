import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { setPlayerGateOpen, usePlayerGateOpen } from "./playerGate";

describe("playerGate", () => {
  it("starts closed and follows setPlayerGateOpen", () => {
    const { result } = renderHook(() => usePlayerGateOpen());
    expect(result.current).toBe(false);
    act(() => setPlayerGateOpen(true));
    expect(result.current).toBe(true);
    act(() => setPlayerGateOpen(false));
    expect(result.current).toBe(false);
  });
});
