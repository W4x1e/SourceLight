import { describe, expect, it, vi } from "vitest";

vi.mock("./lib/api", () => ({ api: { duplicateGroups: vi.fn() } }));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { api } from "./lib/api";
import { useStore } from "./store";
import { EMPTY_FILTER, type Photo } from "./types";

const page = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, captureDate: null, sharpness: null }) as Photo);
const s = () => useStore.getState();
const groups = vi.mocked(api.duplicateGroups);

describe("burst stacks", () => {
  it("are found again for another view, and only then", async () => {
    groups.mockImplementation(async (_t, scope) => (scope ? [[1, 2]] : [[1, 2], [7, 8]]));
    useStore.setState({ filter: { ...EMPTY_FILTER, shootId: 1 }, photos: page(3) });
    await s().toggleStacking();
    expect(s().stackGroups).toEqual([[1, 2]]);
    await s().restack();
    await s().toggleStacking();
    await s().toggleStacking();
    expect(groups).toHaveBeenCalledTimes(1);

    // The filter cleared with stacking on, as the grid tells it.
    useStore.setState({ filter: { ...EMPTY_FILTER }, photos: page(9) });
    await s().restack();
    expect(s().stackGroups).toEqual([[1, 2], [7, 8]]);

    // And changed while it is off.
    await s().toggleStacking();
    useStore.setState({ filter: { ...EMPTY_FILTER, shootId: 1 }, photos: page(3) });
    await s().restack();
    expect(groups).toHaveBeenCalledTimes(2);
    await s().toggleStacking();
    expect(s().stackGroups).toEqual([[1, 2]]);
  });
});
