import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ api: {} }));

import { EMPTY_FILTER, isFilterEmpty, type PhotoFilter } from "../types";
import { activeFilterCount } from "./FilterRail";

/** The folded rail's badge, over every field that narrows the library. */
describe("activeFilterCount", () => {
  it("counts something for every filter that isn't empty", () => {
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0);
    const missed: string[] = [];
    for (const [key, value] of Object.entries(EMPTY_FILTER)) {
      const set = Array.isArray(value) ? [1] : value === false ? true : key === "search" || key === "semantic" ? "sea" : 1;
      const filter = { ...EMPTY_FILTER, [key]: set } as PhotoFilter;
      if (!isFilterEmpty(filter) && activeFilterCount(filter) === 0) missed.push(key);
    }
    expect(missed).toEqual([]);
  });
});
