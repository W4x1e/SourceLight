import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { installImeGuard } from "./imeKeys";

it("leaves the Enter that accepts a conversion to the input method", () => {
  installImeGuard();
  const enter = vi.fn();
  render(<input aria-label="search" onKeyDown={(e) => e.key === "Enter" && enter()} />);
  const box = screen.getByLabelText("search");
  // Chromium's, still composing; then WebKit's, just after.
  fireEvent.keyDown(box, { key: "Enter", isComposing: true });
  fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
  expect(enter).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: "Enter", keyCode: 13 });
  expect(enter).toHaveBeenCalledOnce();
});
