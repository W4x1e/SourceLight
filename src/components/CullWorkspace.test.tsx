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
    openDevelop: vi.fn(),
    closeDevelop: vi.fn(async () => null),
    getPhotos: vi.fn(async () => []),
    getPhotosByIds: vi.fn(async () => []),
    getFacets: vi.fn(async () => ({ total: 0 })),
  },
  fileUrl: (p: string) => p,
  fullUrl: (id: number) => `full/${id}`,
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));
vi.mock("./ZoomableImage", () => ({ default: () => null, zoomSourceLabel: () => "" }));

import { api } from "../lib/api";
import { toast } from "../lib/dialogs";
import { useStore } from "../store";
import { developPhotos } from "../store/develop";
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

/** The frame on screen, when what is around it changes. */
describe("Cull's place", () => {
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
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is kept when the strip or the order changes, or goes to the next frame there", async () => {
    const photos = [{ ...photo(1), flag: 1 }, { ...photo(2), flag: 1 }, photo(3), { ...photo(4), sharpness: 900 }] as Photo[];
    useStore.setState({ photos, searchResults: null, cullSuggest: false, cullSession: null, cullSort: "capture" });
    await act(async () => void render(<CullWorkspace />));
    const shown = () => screen.getByText(/^· p\d\.arw$/).textContent;
    const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
    for (let i = 0; i < 2; i++) await act(async () => void fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    expect(shown()).toBe("· p3.arw");
    await click("To review");
    expect(shown()).toBe("· p3.arw");
    await click("Sharpest");
    expect(shown()).toBe("· p3.arw");
    await click("Capture");
    await click("All");
    await act(async () => void fireEvent.keyDown(document.body, { key: "ArrowLeft" }));
    expect(shown()).toBe("· p2.arw");
    await click("To review");
    expect(shown()).toBe("· p3.arw");
  });

  it("is shared with Develop: the same frames in the same order, and back on the one it closed on", async () => {
    // Browse has them newest first.
    useStore.setState({ photos: [photo(3), photo(2), photo(1)], searchResults: null, cullSuggest: false, cullSession: null, cullSort: "capture" });
    vi.mocked(api.openDevelop).mockImplementation(async (photoId) => ({ photoId, frame: photoId }) as never);
    await act(async () => void render(<CullWorkspace />));
    await act(async () => useStore.getState().openDevelop(1));
    expect(developPhotos(useStore.getState()).map((p) => p.id)).toEqual([1, 2, 3]);
    await act(async () => useStore.getState().openDevelop(3));
    await act(async () => useStore.getState().closeDevelop());
    expect(screen.getByText(/^· p\d\.arw$/).textContent).toBe("· p3.arw");
  });
});

/** What Cull says when there is no frame to show. */
describe("Cull with nothing to show", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("points to Browse when no photos are in scope, and to the filters when they hide them all", async () => {
    useStore.setState({ photos: [], searchResults: null, cullSuggest: false, cullSession: null });
    await act(async () => void render(<CullWorkspace />));
    expect(screen.getByText("No photos to cull. Choose some in Browse.")).toBeTruthy();

    await act(async () => useStore.setState({ photos: [photo(1)] }));
    fireEvent.click(screen.getByRole("button", { name: "Rejects" }));
    expect(screen.getByText("Nothing left here. Choose another filter below.")).toBeTruthy();
  });
});
