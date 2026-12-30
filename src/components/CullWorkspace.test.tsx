import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../lib/api", () => ({
  api: {
    qualityStatus: vi.fn(async () => 0),
    facesStatus: vi.fn(async () => ({ toDetect: 0, toRecognise: 0, recogniserInstalled: false })),
    searchIndexStatus: vi.fn(async () => 0),
    duplicateGroups: vi.fn(async () => []),
    setFlags: vi.fn(async () => null),
  },
  fileUrl: (p: string) => p,
  fullUrl: (id: number) => `full/${id}`,
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));
vi.mock("./ZoomableImage", () => ({ default: () => null, zoomSourceLabel: () => "" }));

import { api } from "../lib/api";
import { toast } from "../lib/dialogs";
import { useStore } from "../store";
import type { Photo } from "../types";
import CullWorkspace from "./CullWorkspace";

const photo = (id: number) =>
  ({ id, filename: `p${id}.arw`, path: `/p${id}.arw`, subjects: [], rating: 0, flag: 0, colorLabel: 0, variant: 0, sharpness: 100, brightness: 0.5, captureDate: `2024-06-0${id} 10:00:00`, width: 6, height: 4 }) as unknown as Photo;

/** The suggested verdicts, over the frames being culled. */
describe("Cull's suggestions", () => {
  beforeEach(() => {
    Element.prototype.scrollTo = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useStore.setState({ photos: [photo(1), photo(2)], searchResults: null, cullSuggest: true, cullGroups: null, cullSession: null });
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("find the bursts of the frames shown, when a shoot's own arrive after Cull opens", async () => {
    await act(async () => void render(<CullWorkspace />));
    await act(async () => useStore.setState({ photos: [photo(3), photo(4)] }));
    expect(vi.mocked(api.duplicateGroups).mock.calls.map(([, scope]) => scope)).toEqual([[1, 2], [3, 4]]);
    // Not again for a verdict.
    await act(async () => useStore.setState({ photos: [{ ...photo(3), flag: 1 }, photo(4)] }));
    expect(api.duplicateGroups).toHaveBeenCalledTimes(2);
  });

  it("don't say they were accepted when they weren't", async () => {
    vi.mocked(api.setFlags).mockRejectedValue(new Error("the catalogue is busy"));
    await act(async () => void render(<CullWorkspace />));
    const accept = screen.getAllByRole("button").find((b) => /accept.*pick/i.test(b.textContent ?? ""))!;
    await act(async () => void fireEvent.click(accept));
    expect(api.setFlags).toHaveBeenCalledOnce();
    expect(vi.mocked(toast).mock.calls).toEqual([["the catalogue is busy", "error"]]);
  });
});
