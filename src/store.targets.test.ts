import { beforeEach, describe, expect, it, vi } from "vitest";

const getPhotos = vi.fn();
const getPhotosByIds = vi.fn();
const openDevelop = vi.fn((photoId: number) => Promise.resolve({ photoId, frame: 1, stack: {} }));
vi.mock("./lib/api", () => ({
  api: {
    getPhotos: () => getPhotos(),
    getFacets: () => Promise.resolve({ untagged: 0 }),
    getPhotosByIds: (ids: number[]) => getPhotosByIds(ids),
    deletePhotos: () => Promise.resolve({ files: 1, rows: 1, bytes: 1, missing: 0 }),
    openDevelop: (id: number) => openDevelop(id),
    closeDevelop: () => Promise.resolve(),
  },
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { confirm, toast } from "./lib/dialogs";
import { useStore } from "./store";
import { developPhotos } from "./store/develop";
import type { Photo } from "./types";

const photo = (id: number) =>
  ({ id, filename: `${id}.arw`, path: `/${id}.arw`, rating: 0, flag: 0, colorLabel: 0, subjects: [] }) as unknown as Photo;
const st = () => useStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  getPhotosByIds.mockImplementation((ids: number[]) => Promise.resolve(ids.map((id) => photo(id))));
  getPhotos.mockResolvedValue([1, 2, 3, 4].map((id) => photo(id)));
  useStore.setState({
    mode: "browse",
    photos: [1, 2, 3, 4].map((id) => photo(id)),
    searchResults: null,
    lightboxSet: null,
    lightboxIndex: null,
    develop: null,
    developWanted: null,
    selected: new Set(),
    focusId: null,
    showExport: false,
    exportIds: null,
    showDevelopExport: false,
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

    useStore.setState({ lightboxIndex: null, mode: "cull", cullTarget: { ids: [4], strip: [] } });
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

  it("keeps a selection of several, with the focus on that photo", () => {
    st().selectPhotos([1, 3]);
    st().openLightbox(0);
    st().lightboxGoTo(2);
    st().openLightbox(null);
    expect([...st().selected]).toEqual([1, 3]);
    expect(st().focusId).toBe(3);
  });
});

it("a photo deleted in the Lightbox gives way to the next, without reading the library again", async () => {
  vi.mocked(confirm).mockResolvedValue(true);
  st().openLightbox(1);
  getPhotos.mockResolvedValue([1, 3, 4].map((id) => photo(id)));
  getPhotosByIds.mockResolvedValue([]);
  await st().deletePhotos([photo(2)]);
  const { lightboxSet, photos, lightboxIndex } = st();
  expect((lightboxSet ?? photos)[lightboxIndex!]?.id).toBe(3);
  expect(getPhotosByIds.mock.calls.flat(2)).toEqual([2]);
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
});
