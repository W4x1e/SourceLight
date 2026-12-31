import { describe, expect, it } from "vitest";
import { gridFractions, nextGrid, peakSize, peakThreshold } from "./composition";

describe("composition grids", () => {
  it("puts the golden grid's lines at the golden section", () => {
    const [a, b] = gridFractions("golden");
    expect(a).toBeCloseTo(0.382, 3);
    expect(b).toBeCloseTo(0.618, 3);
  });

  it("cycles through every grid and back to none", () => {
    expect(nextGrid("off")).toBe("thirds");
    expect(nextGrid("thirds")).toBe("golden");
    expect(nextGrid("golden")).toBe("centre");
    expect(nextGrid("centre")).toBe("off");
  });
});

describe("focus peaking", () => {
  it("asks less of detail, and of contrast, the more sensitive it is", () => {
    expect(peakThreshold(25).share).toBeGreaterThan(peakThreshold(75).share);
    expect(peakThreshold(25).floor).toBeGreaterThan(peakThreshold(75).floor);
    expect(peakThreshold(-10)).toEqual(peakThreshold(0));
    expect(peakThreshold(500)).toEqual(peakThreshold(100));
  });

  it("measures a source at its own size unless a texture can't hold it", () => {
    expect(peakSize(6000, 4000)).toEqual({ width: 6000, height: 4000 });
    expect(peakSize(11648, 8736)).toEqual({ width: 8192, height: 6144 });
    expect(peakSize(4000, 6000, 3000)).toEqual({ width: 2000, height: 3000 });
  });
});
