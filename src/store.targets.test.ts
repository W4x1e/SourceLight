import { beforeEach, describe, expect, it, vi } from "vitest";

const getPhotos = vi.fn();
const setRating = vi.fn((_ids: number[], _rating: number) => Promise.resolve());
const openDevelop = vi.fn((photoId: number) => Promise.resolve({ photoId, frame: 1, stack: {} }));
let undo: (v: unknown) => void = () => {};
const duplicateGroups = vi.fn((_threshold: number, _within: number[] | null) => Promise.resolve([[1, 2]]));
vi.mock("./lib/api", () => ({
  api: {
    getPhotos: () => getPhotos(),
    getFacets: () => Promise.resolve({ untagged: 0 }),
    getPhotosByIds: (ids: number[]) => Promise.resolve(ids.map((id) => photo(id))),
    setRating: (ids: number[], rating: number) => setRating(ids, rating),
    openDevelop: (id: number) => openDevelop(id),
    closeDevelop: () => Promise.resolve(),
    undoDevelop: () => new Promise((resolve) => (undo = resolve)),
    indexForSearch: () => Promise.resolve(),
    duplicateGroups: (threshold: number, within: number[] | null) => duplicateGroups(threshold, within),
  },
}));
vi.mock("./lib/aiReady", async (real) => ({
  ...(await real<typeof import("./lib/aiReady")>()),
  ensureAi: () => Promise.resolve(true),
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { toast } from "./lib/dialogs";
import { useStore } from "./store";
import { developPhotos } from "./store/onScreen";
import type { Photo } from "./types";

const photo = (id: number, more: Partial<Photo> = {}) =>
  ({ id, filename: `${id}.arw`, rating: 0, flag: 0, colorLabel: 0, subjects: [], ...more }) as unknown as Photo;
const st = () => useStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  getPhotos.mockResolvedValue([1, 2, 3, 4].map((id) => photo(id)));
  useStore.setState({
    mode: "browse",
    photos: [1, 2, 3, 4].map((id) => photo(id)),
    searchResults: null,
    lightboxSet: null,
    lightboxIndex: null,
    develop: null,
    developWanted: null,
    developSet: null,
    selected: new Set(),
    focusId: null,
    showExport: false,
    exportIds: null,
    showDevelopExport: false,
    stacking: false,
    stackGroups: null,
  });
});

/** Export acts on the photo in front of you. */
describe("what Export exports", () => {
  it("opens Develop's own dialog in Develop, whatever Browse has selected", async () => {
    st().selectPhotos([1]);
    await st().openDevelop(3);
    await st().exportSelection();
    expect(st().showDevelopExport).toBe(true);
    expect(st().showExport).toBe(false);
  });

  it("takes the Lightbox's photo, and Cull's", async () => {
    st().selectPhotos([1]);
    st().openLightbox(2);
    await st().exportSelection();
    expect(st().exportIds).toEqual([3]);

    useStore.setState({ lightboxIndex: null, mode: "cull", cullTarget: [4] });
    await st().exportSelection();
    expect(st().exportIds).toEqual([4]);
  });

  it("takes the selection in Browse, and says so when there is none", async () => {
    await st().exportSelection();
    expect(st().showExport).toBe(false);
    expect(toast).toHaveBeenCalledOnce();
    st().selectPhotos([1, 2]);
    await st().exportSelection();
    expect(st().showExport).toBe(true);
    expect(st().exportIds).toBeNull();
  });
});

describe("the set Develop steps through", () => {
  const ids = () => developPhotos(st()).map((p) => p.id);

  it("is the one it was opened from, kept while stepping and dropped on the way out", async () => {
    await st().openDevelop(9, [photo(8), photo(9), photo(7)]);
    expect(ids()).toEqual([8, 9, 7]);
    await st().openDevelop(7);
    expect(ids()).toEqual([8, 9, 7]);
    await st().closeDevelop();
    expect(ids()).toEqual([1, 2, 3, 4]);
  });

  it("is a workspace's when it came through the Lightbox, and search results from the grid", async () => {
    st().openLightbox(1, [photo(20), photo(21)]);
    await st().openDevelop(21);
    expect(ids()).toEqual([20, 21]);
    await st().closeDevelop();

    useStore.setState({ searchResults: [photo(4), photo(1)] });
    await st().openDevelop(4);
    expect(ids()).toEqual([4, 1]);
  });

  it("names a photo that is in no list", async () => {
    await st().openDevelop(99);
    await vi.waitFor(() => expect(developPhotos(st())[0]?.filename).toBe("99.arw"));
  });

  it("shows a verdict given while stepping through it", async () => {
    await st().openDevelop(9, [photo(8), photo(9)]);
    await st().compareApply([9], { rating: 4 });
    expect(developPhotos(st())[1]?.rating).toBe(4);
  });
});

describe("coming back to the grid", () => {
  it("is on the photo last looked at", async () => {
    st().selectPhotos([1]);
    st().openLightbox(0);
    st().lightboxGoTo(3);
    st().openLightbox(null);
    expect([...st().selected]).toEqual([4]);
    expect(st().focusId).toBe(4);

    await st().openDevelop(2);
    await st().closeDevelop();
    expect([...st().selected]).toEqual([2]);
  });

  it("keeps a selection of several, moving only within it", () => {
    st().selectPhotos([1, 3]);
    st().openLightbox(0);
    st().lightboxGoTo(2);
    st().openLightbox(null);
    expect([...st().selected]).toEqual([1, 3]);
    expect(st().focusId).toBe(3);
    st().openLightbox(1);
    st().openLightbox(null);
    expect(st().focusId).toBe(3);
  });
});

describe("a reload in the background", () => {
  it("leaves the Lightbox on its photo when others arrive ahead of it", async () => {
    st().openLightbox(2);
    getPhotos.mockResolvedValue([10, 11, 1, 2, 3, 4].map((id) => photo(id)));
    await st().reload();
    expect(st().photos[st().lightboxIndex!]?.id).toBe(3);
    expect(st().lightboxSet).toBeNull();

    // Judged out of the filter: the set it was in stays.
    getPhotos.mockResolvedValue([photo(10)]);
    await st().reload();
    expect(st().lightboxSet?.[st().lightboxIndex!]?.id).toBe(3);
  });

  it("does not take back a star given while it was on its way", async () => {
    let land: (rows: Photo[]) => void = () => {};
    getPhotos.mockReturnValue(new Promise((resolve) => (land = resolve)));
    const reloading = st().reload();
    await st().compareApply([2], { rating: 5 });
    land([1, 2, 3, 4].map((id) => photo(id)));
    await reloading;
    expect(st().photos.find((p) => p.id === 2)?.rating).toBe(5);

    // One read before the change was made has nothing to add to the next.
    getPhotos.mockResolvedValue([photo(2, { rating: 1 })]);
    await st().reload();
    expect(st().photos[0]?.rating).toBe(1);
  });
});

describe("answers that come too late", () => {
  it("do not bring Develop back once it is closed", async () => {
    await st().openDevelop(1);
    const undoing = st().undoDevelop();
    await st().closeDevelop();
    undo({ photoId: 1, frame: 2 });
    await undoing;
    expect(st().develop).toBeNull();
  });
});

describe("a rating that fails", () => {
  it("is said where it can be seen", async () => {
    setRating.mockRejectedValueOnce("database is locked");
    await st().compareApply([1], { rating: 3 });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("locked"), "error");
    expect(st().photos[0]?.rating).toBe(0);
  });
});

describe("burst stacks", () => {
  it("cover the whole library, and are found again when photos are indexed", async () => {
    await st().toggleStacking();
    expect(duplicateGroups).toHaveBeenLastCalledWith(expect.anything(), null);
    await st().runIndexing();
    expect(duplicateGroups).toHaveBeenCalledTimes(2);
    await st().toggleStacking();
    await st().refreshStacks();
    expect(st().stackGroups).toBeNull();
  });
});
