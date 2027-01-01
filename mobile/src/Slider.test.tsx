// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import Slider from "./Slider";

it("snaps a drag near the rest onto it, but not a step of the arrow keys", () => {
  const onChange = vi.fn();
  render(<Slider label="Exposure" value={0} min={-5} max={5} step={0.05} format={String} onChange={onChange} />);
  const range = screen.getByRole("slider");
  fireEvent.pointerDown(range);
  fireEvent.change(range, { target: { value: "0.1" } });
  expect(onChange).toHaveBeenLastCalledWith(0);
  fireEvent.keyDown(range, { key: "ArrowRight" });
  fireEvent.change(range, { target: { value: "0.05" } });
  expect(onChange).toHaveBeenLastCalledWith(0.05);
});
