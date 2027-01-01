import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/api", () => ({
  api: {
    getPhotos: vi.fn(),
    getFacets: vi.fn(),
    getExtraFacets: vi.fn(async () => ({})),
    getPhotosByIds: vi.fn(),
    setFlag: vi.fn(async () => null),
    setFlags: vi.fn(async () => null),
    setRating: vi.fn(async () => null),
    scanLibrary: vi.fn(),
    listLibraryFolders: vi.fn(async () => ({ folders: [], unfiled: 0 })),
    deletePhotos: vi.fn(async () => ({ files: 1, rows: 1, bytes: 1, missing: 0 })),
  },
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn(async () => true) }));

import { api } from "./lib/api";
import { useStore } from "./store";
import { EMPTY_FILTER, type Photo } from "./types";

const m = vi.mocked(api);
const photo = (id: number, over: Partial<Photo> = {}): Photo =>
  ({ id, rating: 0, flag: 0, colorLabel: 0, flagSuggested: false, variant: 0, filename: `p${id}.arw`, ...over }) as Photo;
const page = (n = 9) => Array.from({ length: n }, (_, i) => photo(i + 1));
const s = () => useStore.getState();
/** An answer that comes when told to. */
function later<T>() {
  let land!: (v: T) => void;
  const answer = new Promise<T>((r) => (land = r));
  return { answer, land };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getPhotos.mockImplementation(async () => page());
  m.getFacets.mockResolvedValue({ total: 9 } as never);
  useStore.setState({
    photos: page(),
    searchResults: null,
    lightboxSet: null,
    lightboxIndex: null,
    compare: null,
    slideshow: null,
    selected: new Set(),
    focusId: null,
    filter: { ...EMPTY_FILTER },
    committedFilter: { ...EMPTY_FILTER },
  });
});

describe("a first scan", () => {
  it("shows its photos as it goes, however long each look takes to load", async () => {
    vi.useFakeTimers();
    try {
      useStore.setState({ photos: [], loading: false });
      const scan = later<never>();
      m.scanLibrary.mockReturnValue(scan.answer);
      m.getPhotos.mockImplementation(() => new Promise((r) => setTimeout(() => r(page() as never), 5000)));
      const scanning = s().runScan("/photos");
      await vi.advanceTimersByTimeAsync(9000);
      expect(s().photos).toHaveLength(9);
      scan.land({ added: 0, relinked: 0, missing: 0, failed: 0, firstFailure: null } as never);
      await vi.runAllTimersAsync();
      await scanning;
    } finally {
      vi.useRealTimers();
    }
  });
});

/** Rows are read before a verdict and land after it. */
describe("a verdict given while photos load", () => {
  it("survives the grid's reload", async () => {
    const rows = later<Photo[]>();
    m.getPhotos.mockReturnValue(rows.answer as never);
    const loading = s().reload();
    await s().compareApply([2], { flag: -1 });
    await s().acceptSuggestions([{ id: 3, flag: 1 }], undefined, true);
    rows.land(page());
    await loading;
    expect(s().photos.slice(0, 3).map((p) => [p.flag, p.flagSuggested])).toEqual([
      [0, false],
      [-1, false],
      [1, true],
    ]);
  });

  it("survives a change's own rows waiting for the counts", async () => {
    const facets = later<never>();
    m.getPhotosByIds.mockResolvedValue([photo(2)] as never);
    m.getFacets.mockReturnValue(facets.answer);
    const loading = s().refreshPhotos([2]);
    await s().compareApply([2], { rating: 5 });
    facets.land({ total: 9 } as never);
    await loading;
    expect(s().photos[1]?.rating).toBe(5);
  });

  it("does not outlive the load it was given during", async () => {
    await s().compareApply([2], { flag: -1 });
    await s().reload();
    expect(s().photos[1]?.flag).toBe(0);
  });
});

it("a flag set by hand is no longer the accepted suggestion", async () => {
  useStore.setState({ photos: [photo(1, { flag: -1, flagSuggested: true })] });
  await s().compareApply([1], { flag: 1 });
  expect(s().photos[0]).toMatchObject({ flag: 1, flagSuggested: false });
});

describe("a selection changed while a filter loads", () => {
  const filterThen = async (change: () => void) => {
    vi.useFakeTimers();
    try {
      const rows = later<Photo[]>();
      m.getPhotos.mockReturnValue(rows.answer as never);
      useStore.setState({ selected: new Set([1, 2, 9]), focusId: 9 });
      s().setFilter({ ...EMPTY_FILTER, ratings: [0] });
      await vi.advanceTimersByTimeAsync(200);
      change();
      rows.land(page(8));
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }
  };

  it("stays as it was changed", async () => {
    await filterThen(() => s().select(5, "single"));
    expect([...s().selected]).toEqual([5]);
  });

  it("stays cleared", async () => {
    await filterThen(() => s().clearSelection());
    expect(s().selected.size).toBe(0);
  });

  it("still loses what the filter hides", async () => {
    await filterThen(() => {});
    expect([...s().selected]).toEqual([1, 2]);
  });
});

it("a photo deleted from a Similar view leaves it, and the Lightbox moves on", async () => {
  useStore.setState({ searchResults: [photo(1), photo(2), photo(3)], lightboxIndex: 1 });
  m.getPhotosByIds.mockResolvedValue([photo(1), photo(3)] as never);
  await s().deletePhotos([photo(2)]);
  expect(s().searchResults?.map((p) => p.id)).toEqual([1, 3]);
  expect(s().searchResults?.[s().lightboxIndex!]?.id).toBe(3);
});

it("a delete goes on to the photo after, and keeps the selection when it fails", async () => {
  useStore.setState({ mode: "browse", selected: new Set([4, 5]), focusId: 5 });
  m.deletePhotos.mockRejectedValueOnce("The Recycle Bin is not available");
  await s().deletePhotos([photo(4), photo(5)]);
  expect([...s().selected]).toEqual([4, 5]);

  m.getPhotos.mockResolvedValue(page().filter((p) => p.id !== 4 && p.id !== 5) as never);
  await s().deletePhotos([photo(4), photo(5)]);
  expect([...s().selected]).toEqual([6]);
  expect(s().focusId).toBe(6);
});

describe("closing the Lightbox", () => {
  it("leaves the grid on the photo it was on, unless several were selected", () => {
    s().select(2, "single");
    s().openLightbox(1);
    s().lightboxGoTo(6);
    s().openLightbox(null);
    expect([s().focusId, [...s().selected], s().anchorId]).toEqual([7, [7], 7]);

    s().selectPhotos([1, 2, 3]);
    s().openLightbox(0);
    s().lightboxGoTo(4);
    s().openLightbox(null);
    expect([s().focusId, [...s().selected]]).toEqual([5, [1, 2, 3]]);
  });
});

describe("a load that fails", () => {
  it("takes its message down once a load works, and leaves any other", async () => {
    m.getPhotos.mockRejectedValueOnce("The library is busy");
    await s().reload();
    expect(s().error).toContain("busy");
    await s().reload();
    expect(s().error).toBeNull();

    s().setError("scan failed");
    await s().reload();
    expect(s().error).toBe("scan failed");
    s().setError(null);
  });
});
