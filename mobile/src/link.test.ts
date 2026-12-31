import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ api: {} }));

import { refusalText } from "./link";

describe("refusalText", () => {
  it("says what to do when the computer refused this phone", () => {
    expect(refusalText("notPaired")?.hint).toContain("pair again");
    expect(refusalText("updatePhone")?.hint).toContain("on this phone");
    expect(refusalText("updateComputer")?.hint).toContain("on the computer");
  });

  it("leaves a computer that can't be reached as that", () => {
    expect(refusalText("network: timed out")).toBeNull();
  });
});
