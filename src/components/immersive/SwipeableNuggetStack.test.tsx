import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SwipeableNuggetStack from "./SwipeableNuggetStack";

// iOS cancels a tap when the touch itself changes what is on screen, so a
// plain tap on a card's buttons must not re-render the stack.
describe("SwipeableNuggetStack taps", () => {
  const setup = () => {
    const onTap = vi.fn();
    render(
      <SwipeableNuggetStack unlockedCount={3} activeIndex={1} onSwipe={() => {}}>
        {() => <button onClick={onTap}>Tell me more</button>}
      </SwipeableNuggetStack>,
    );
    return onTap;
  };

  it("keeps the screen unchanged when a finger touches down without moving", () => {
    setup();
    const tell = screen.getByText("Tell me more");
    fireEvent.touchStart(tell, { touches: [{ clientX: 100, clientY: 100 }] });
    expect(screen.getByLabelText("Next nugget")).toBeInTheDocument();
    expect(screen.getByLabelText("Previous nugget")).toBeInTheDocument();
  });

  it("still hides the arrows once the finger moves sideways", () => {
    setup();
    const tell = screen.getByText("Tell me more");
    fireEvent.touchStart(tell, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(tell, { touches: [{ clientX: 60, clientY: 102 }] });
    expect(screen.queryByLabelText("Next nugget")).toBeNull();
  });
});
