import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/api", () => ({ api: { setFlag: vi.fn(), setFlags: vi.fn(), undoVerdict: vi.fn() } }));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { api } from "./lib/api";
import { toast } from "./lib/dialogs";
import { useStore } from "./store";
import type { Photo } from "./types";

const m = vi.mocked(api);
const s = () => useStore.getState();
const photo = (id: number) => ({ id, flag: 0, rating: 0, colorLabel: 0 }) as Photo;

beforeEach(() => {
  vi.clearAllMocks();
  m.setFlag.mockResolvedValue(null as never);
  m.setFlags.mockResolvedValue(null as never);
  useStore.setState({
    photos: [],
    searchResults: null,
    lightboxSet: null,
    slideshow: null,
    error: null,
    compare: {
      sets: [[photo(1), photo(2), photo(3)], [photo(4), photo(5)]],
      index: 0,
      focusId: 1,
      source: "duplicates",
      threshold: 0.9,
    },
  });
});

describe("Keep this one", () => {
  it("is one change, so one Undo takes it back, and goes on to the next set", async () => {
    await s().compareKeep(2);
    expect(m.setFlag).not.toHaveBeenCalled();
    expect(m.setFlags).toHaveBeenCalledOnce();
    expect(m.setFlags).toHaveBeenCalledWith(
      [
        { id: 2, flag: 1 },
        { id: 1, flag: -1 },
        { id: 3, flag: -1 },
      ],
      "Flag",
      false,
    );
    expect(s().compare?.sets[0]?.map((p) => p.flag)).toEqual([-1, 1, -1]);
    expect(s().compare?.index).toBe(1);
  });
});

describe("a verdict that can't be saved", () => {
  beforeEach(() => {
    m.setFlag.mockRejectedValue(new Error("the catalogue is busy"));
    m.setFlags.mockRejectedValue(new Error("the catalogue is busy"));
  });

  it.each([
    ["Keep this one", () => s().compareKeep(1)],
    ["Reject the rest", () => s().compareRejectExtras(1)],
    ["a flag", () => s().compareApply([1], { flag: 1 })],
  ])("says so over any view, and stays on the set: %s", async (_name, judge) => {
    await judge();
    expect(toast).toHaveBeenCalledWith("the catalogue is busy", "error");
    expect(s().compare?.index).toBe(0);
    expect(s().compare?.sets[0]?.every((p) => p.flag === 0)).toBe(true);
  });
});
