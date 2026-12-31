import { fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import MaskOverlay from "./MaskOverlay";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Turning the photo leaves a radial mask lying on its side: the mask's own
 *  long axis then runs down the frame, and its grip with it. */
it("puts a turned ellipse's grips on its own axes, and drags along them", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("PointerEvent", MouseEvent);
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
  const onChange = vi.fn();
  const shape = { type: "radial" as const, cx: 0.5, cy: 0.5, radiusX: 0.3, radiusY: 0.1, angle: Math.PI / 2, feather: 0.5 };
  const { container } = render(
    <MaskOverlay
      frameAspect={1}
      framePx={{ width: 100, height: 100 }}
      view={null}
      component={{ shape, inverted: false, mode: "add" }}
      brush={{ size: 0.05, hardness: 0.5, erase: false }}
      onChange={onChange}
      onCommit={vi.fn()}
    />,
  );
  const [, long] = [...container.querySelectorAll<HTMLElement>(".rounded-full")];
  expect(parseFloat(long!.style.left)).toBeCloseTo(50);
  expect(parseFloat(long!.style.top)).toBeCloseTo(80);

  fireEvent.pointerDown(long!, { button: 0, clientX: 50, clientY: 80 });
  fireEvent.pointerMove(long!, { clientX: 50, clientY: 90 });
  expect(onChange.mock.lastCall![0].shape.radiusX).toBeCloseTo(0.4);
  expect(onChange.mock.lastCall![0].shape.radiusY).toBeCloseTo(0.1);
});
