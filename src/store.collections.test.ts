import { beforeEach, describe, expect, it, vi } from "vitest";

const refused = () => Promise.reject(new Error("there's already a collection called “Best”"));
vi.mock("./lib/api", () => ({
  api: {
    createCollection: vi.fn(),
    renameCollection: vi.fn(),
    deleteCollection: vi.fn(),
    addToCollection: vi.fn(async () => null),
    listCollections: vi.fn(async () => []),
    listCollectionGroups: vi.fn(async () => []),
    listSmartCollections: vi.fn(async () => []),
    saveSmartCollection: vi.fn(async () => 1),
    highlights: vi.fn(async () => [1]),
    getPhotos: vi.fn(async () => []),
    getFacets: vi.fn(async () => ({})),
  },
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));
vi.mock("./lib/aiReady", async (original) => ({
  ...(await original<typeof import("./lib/aiReady")>()),
  ensureAi: vi.fn(async () => true),
}));

import { api } from "./lib/api";
import { confirm, toast } from "./lib/dialogs";
import { useStore } from "./store";
import type { Photo } from "./types";

const m = vi.mocked(api);
const s = () => useStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ collections: [], smartCollections: [], searchResults: null });
});

describe("collections", () => {
  it("say why a name was refused", async () => {
    m.createCollection.mockImplementation(refused);
    m.renameCollection.mockImplementation(refused);
    m.deleteCollection.mockImplementation(refused);
    expect(await s().createCollection("Best")).toBeNull();
    await s().renameCollection(2, "Best");
    await s().deleteCollection(2);
    expect(vi.mocked(toast).mock.calls).toEqual(
      Array.from({ length: 3 }, () => ["there's already a collection called “Best”", "error"]),
    );
  });

  it("number a second set of highlights of the same view", async () => {
    m.createCollection.mockResolvedValue(7);
    useStore.setState({
      photos: [{ id: 1, flag: 0 } as Photo],
      collections: [{ id: 1, name: "Highlights · this view" }, { id: 2, name: "Highlights · this view 2" }] as never,
    });
    await s().makeHighlights(1, "this view");
    expect(m.createCollection).toHaveBeenCalledWith("Highlights · this view 3");
  });
});

describe("a view saved under a name in use", () => {
  beforeEach(() => useStore.setState({ smartCollections: [{ id: 1, name: "Best" }] as never }));

  it("replaces the old one only when told to", async () => {
    vi.mocked(confirm).mockResolvedValue(false);
    await s().saveCurrentAsSmart(" Best ");
    expect(m.saveSmartCollection).not.toHaveBeenCalled();
    vi.mocked(confirm).mockResolvedValue(true);
    await s().saveCurrentAsSmart(" Best ");
    expect(m.saveSmartCollection).toHaveBeenCalledWith("Best", s().committedFilter);
  });

  it("asks nothing for a new name", async () => {
    await s().saveCurrentAsSmart("Rest");
    expect(confirm).not.toHaveBeenCalled();
    expect(m.saveSmartCollection).toHaveBeenCalledOnce();
  });
});
