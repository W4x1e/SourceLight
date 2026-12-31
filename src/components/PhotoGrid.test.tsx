import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ api: {}, fileUrl: (p: string) => p }));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { useStore } from "../store";
import { EMPTY_FILTER, type Photo } from "../types";
import PhotoGrid from "./PhotoGrid";

/** The grid with nothing in it: which of its empty states it shows. */
describe("PhotoGrid when empty", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useStore.setState({ photos: [], searchResults: null, filter: EMPTY_FILTER, committedFilter: EMPTY_FILTER });
  });
  afterEach(() => {
    act(() => useStore.setState({ scanning: null }));
    vi.unstubAllGlobals();
  });

  it("says photos are being read during a first scan, not that none were found", () => {
    useStore.setState({ scanning: { phase: "scan", current: 0, total: 0, message: "" } });
    const { rerender } = render(<PhotoGrid />);
    expect(screen.getByText("Reading your photos…")).toBeTruthy();
    expect(screen.getByText("Looking for photos…")).toBeTruthy();
    expect(screen.queryByText("No photos in this library yet")).toBeNull();

    act(() => useStore.setState({ scanning: { phase: "scan", current: 120, total: 3000, message: "" } }));
    rerender(<PhotoGrid />);
    expect(screen.getByText("120 / 3,000")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("4");
  });

  it("offers a folder as well as a scan when the library is empty", () => {
    render(<PhotoGrid />);
    expect(screen.getByText("No photos in this library yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add folder…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan for new photos" })).toBeTruthy();
  });

  it("points at the filters when they are what left it empty, scan or no scan", () => {
    const filter = { ...EMPTY_FILTER, minRating: 5 };
    useStore.setState({ filter, committedFilter: filter, scanning: { phase: "scan", current: 1, total: 9, message: "" } });
    render(<PhotoGrid />);
    expect(screen.getByText("No photos match these filters")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add folder…" })).toBeNull();
  });
});

/** The grid with photos, laid out: jsdom gives every element no size. */
describe("PhotoGrid with photos", () => {
  const photos = Array.from(
    { length: 40 },
    (_, i) => ({ id: i + 1, filename: `p${i + 1}.arw`, captureDate: null, rating: 0, flag: 0, colorLabel: 0, variant: 0 }) as Photo,
  );
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    Element.prototype.scrollTo = () => {};
    useStore.setState({
      photos: [],
      searchResults: null,
      filter: EMPTY_FILTER,
      committedFilter: EMPTY_FILTER,
      groupByDate: false,
      gridScrollTop: 0,
      focusId: null,
      lightboxIndex: null,
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useStore.setState({ photos: [], stacking: false, stackGroups: null, lightboxIndex: null, gridScrollTop: 0 });
  });

  it("comes back to where it was scrolled, from the first visit on", () => {
    // As at launch: empty first, then the photos.
    const first = render(<PhotoGrid />);
    act(() => useStore.setState({ photos }));
    screen.getByRole("grid").scrollTop = 900;
    first.unmount();
    expect(useStore.getState().gridScrollTop).toBe(900);
    render(<PhotoGrid />);
    expect(screen.getByRole("grid").scrollTop).toBe(900);
  });

  it("shows a new filter's photos from the top, and not one's own verdicts", () => {
    useStore.setState({ photos });
    const first = render(<PhotoGrid />);
    const grid = () => screen.getByRole("grid");
    grid().scrollTop = 900;
    act(() => useStore.setState({ photos: photos.map((p) => ({ ...p, rating: 3 })) }));
    expect(grid().scrollTop).toBe(900);
    act(() => useStore.setState({ committedFilter: { ...EMPTY_FILTER, semantic: "sunset" } }));
    act(() => useStore.setState({ photos: photos.slice(1) }));
    expect(grid().scrollTop).toBe(0);
    // Nor back to a place in the last one, when it changed on another page.
    grid().scrollTop = 900;
    first.unmount();
    useStore.setState({ committedFilter: EMPTY_FILTER });
    render(<PhotoGrid />);
    expect(grid().scrollTop).toBe(0);
  });

  it("keeps its date headings after a collection shown in its own order is let go", () => {
    const dated = photos.map((p) => ({ ...p, captureDate: "2024-06-12 10:00:00" }));
    const custom = { ...EMPTY_FILTER, sort: "custom" as const };
    useStore.setState({ photos: dated, groupByDate: true, committedFilter: { ...custom, collectionId: 1 } });
    render(<PhotoGrid />);
    expect(screen.queryByText("June 2024")).toBeNull();
    act(() => useStore.setState({ committedFilter: custom }));
    expect(screen.getByText("June 2024")).toBeTruthy();
  });

  it("doesn't take the timeline's last jump again on the way back from Cull", () => {
    const filter = { ...EMPTY_FILTER, minRating: 5 };
    useStore.setState({ photos, filter, committedFilter: filter, gridJump: { period: "2023-06", seq: 1 } });
    render(<PhotoGrid />);
    expect(useStore.getState().filter).toEqual(filter);
    act(() => useStore.getState().jumpGridTo("2023-06"));
    expect(useStore.getState().filter.dateFrom).toBe("2023-06-01");
  });

  it("opens the photo with the ring after Escape has cleared the selection", () => {
    useStore.setState({ photos });
    render(<PhotoGrid />);
    act(() => useStore.getState().select(3, "single"));
    act(() => useStore.getState().clearSelection());
    fireEvent.keyDown(screen.getAllByRole("gridcell")[2]!, { key: "Enter" });
    expect(useStore.getState().lightboxIndex).toBe(2);
  });

  it("leaves Enter and Space on a stack's badge to the badge", async () => {
    // `restack` would ask the backend for this view's own groups.
    useStore.setState({ photos, stacking: true, stackGroups: [[1, 2, 3]], restack: async () => {} });
    render(<PhotoGrid />);
    await act(async () => {});
    const badge = screen.getByTitle(/Stack of 3/);
    expect(fireEvent.keyDown(badge, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(badge, { key: " " })).toBe(true);
    expect(useStore.getState().lightboxIndex).toBeNull();
    fireEvent.keyDown(screen.getAllByRole("gridcell")[1]!, { key: "Enter" });
    expect(useStore.getState().lightboxIndex).not.toBeNull();
  });
});
