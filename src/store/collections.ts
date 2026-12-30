import { api } from "../lib/api";
import { ensureAi, errorText } from "../lib/aiReady";
import type { CollectionGroup } from "../bindings";
import { confirm, toast } from "../lib/dialogs";
import { t } from "../i18n";
import { highlightCandidates } from "../lib/survey";
import { EMPTY_FILTER, type Collection, type SmartCollection } from "../types";
import type { Slice } from "./types";

/**
 * Collections, their groups, and saved views.
 */

/** Runs a change, saying why when it fails — a name already in use, most
 *  often — rather than closing the box it was typed in on nothing. */
async function saying<T>(change: () => Promise<T>): Promise<T | null> {
  try {
    return await change();
  } catch (e) {
    toast(errorText(e), "error");
    return null;
  }
}

export interface CollectionsSlice {
  /** Makes a collection of these photos — Cull's picks — and says so. */
  saveAsCollection: (name: string, ids: number[]) => Promise<void>;
  /** The best `count` of the photos in view, as a new collection. */
  makeHighlights: (count: number, label: string) => Promise<void>;

  collections: Collection[];
  loadCollections: () => Promise<void>;
  /** Groups of collections and saved views. */
  collectionGroups: CollectionGroup[];
  createCollectionGroup: (name: string) => Promise<void>;
  renameCollectionGroup: (id: number, name: string) => Promise<void>;
  deleteCollectionGroup: (id: number) => Promise<void>;
  setCollectionGroup: (id: number, smart: boolean, groupId: number | null) => Promise<void>;
  /** Moves photos within the collection shown, before another or to the end. */
  arrangeCollection: (photoIds: number[], before: number | null) => Promise<void>;
  /** The new collection's id; null, with the reason in a toast, if refused. */
  createCollection: (name: string) => Promise<number | null>;
  renameCollection: (id: number, name: string) => Promise<void>;
  /** Takes the selected photos out of the collection the grid is showing. */
  removeSelectionFromCollection: () => Promise<void>;
  deleteCollection: (id: number) => Promise<void>;
  addSelectionToCollection: (id: number) => Promise<void>;

  smartCollections: SmartCollection[];
  loadSmartCollections: () => Promise<void>;
  saveCurrentAsSmart: (name: string) => Promise<void>;
  deleteSmartCollection: (id: number) => Promise<void>;
}

export const createCollectionsSlice: Slice<CollectionsSlice> = (set, get) => ({
  saveAsCollection: async (name, ids) => {
    if (!name.trim() || ids.length === 0) return;
    try {
      const id = await api.createCollection(name.trim());
      await api.addToCollection(id, ids);
      await get().loadCollections();
      toast(t("store.collection.saved", { count: ids.length, name: name.trim() }), "success");
    } catch (e) {
      toast(String(e), "error");
    }
  },

  makeHighlights: async (count, label) => {
    const pool = get().searchResults ?? get().photos;
    const candidates = highlightCandidates(pool);
    if (candidates.length === 0) {
      toast(t("store.highlights.nothing"), "info");
      return;
    }
    // Scored by the search model's idea of a good photo.
    if (!(await ensureAi("search"))) return;
    try {
      const ids = await api.highlights(
        candidates.map((p) => p.id),
        count,
      );
      if (ids.length === 0) {
        toast(t("store.highlights.notIndexed"), "info");
        return;
      }
      // Names are unique: a second "Highlights · this view" failed at the end.
      const base = t("store.highlights.collectionName", { label });
      const taken = new Set(get().collections.map((c) => c.name));
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
      const id = await api.createCollection(name);
      await api.addToCollection(id, ids);
      await get().loadCollections();
      get().replaceFilter({ ...EMPTY_FILTER, collectionId: id });
      toast(t("store.highlights.made", { count: ids.length, total: pool.length, name }), "success");
    } catch (e) {
      toast(String(e), "error");
    }
  },

  collections: [],

  loadCollections: async () => {
    try {
      const [collections, collectionGroups] = await Promise.all([
        api.listCollections(),
        api.listCollectionGroups(),
      ]);
      set({ collections, collectionGroups });
    } catch (e) {
      console.error("collections load failed", e);
      set({ error: String(e) });
    }
  },

  createCollection: async (name) => {
    if (!name.trim()) return null;
    const id = await saying(() => api.createCollection(name.trim()));
    if (id !== null) await get().loadCollections();
    return id;
  },

  renameCollection: async (id, name) => {
    if (!name.trim()) return;
    await saying(() => api.renameCollection(id, name.trim()));
    await get().loadCollections();
  },

  removeSelectionFromCollection: async () => {
    const id = get().filter.collectionId;
    const ids = [...get().selected];
    if (id == null || ids.length === 0) return;
    try {
      await api.removeFromCollection(id, ids);
    } catch (e) {
      toast(errorText(e), "error");
      return;
    }
    get().clearSelection();
    await get().loadCollections();
    await get().reload();
  },

  deleteCollection: async (id) => {
    try {
      await api.deleteCollection(id);
    } catch (e) {
      toast(errorText(e), "error");
      return;
    }
    // Drop the filter if it was pinned to the collection just removed.
    if (get().filter.collectionId === id) {
      get().setFilter({ ...get().filter, collectionId: null });
    }
    await get().loadCollections();
  },

  addSelectionToCollection: async (id) => {
    const sel = get().selected;
    if (sel.size === 0) return;
    await api.addToCollection(id, [...sel]);
    await get().loadCollections();
  },

  smartCollections: [],

  collectionGroups: [],
  createCollectionGroup: async (name) => {
    try {
      await api.createCollectionGroup(name);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""), "error");
    }
    await get().loadCollections();
  },
  renameCollectionGroup: async (id, name) => {
    try {
      await api.renameCollectionGroup(id, name);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""), "error");
    }
    await get().loadCollections();
  },
  deleteCollectionGroup: async (id) => {
    await saying(() => api.deleteCollectionGroup(id));
    await Promise.all([get().loadCollections(), get().loadSmartCollections()]);
  },
  setCollectionGroup: async (id, smart, groupId) => {
    await saying(() => api.setCollectionGroup(id, smart, groupId));
    await (smart ? get().loadSmartCollections() : get().loadCollections());
  },
  arrangeCollection: async (photoIds, before) => {
    const collection = get().committedFilter.collectionId;
    if (collection == null || photoIds.length === 0) return;
    try {
      await api.moveInCollection(collection, photoIds, before);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""), "error");
    }
    await get().reload();
  },

  loadSmartCollections: async () => {
    try {
      set({ smartCollections: await api.listSmartCollections() });
    } catch (e) {
      console.error("smart collections load failed", e);
      set({ error: String(e) });
    }
  },

  // Saves the *committed* filter (what the grid is actually showing), not the
  // debounced draft, so a saved query matches what the user sees.
  saveCurrentAsSmart: async (name) => {
    const called = name.trim();
    if (!called) return;
    const filter = get().committedFilter;
    // Saving under a name in use replaces that view, which can't be undone.
    if (get().smartCollections.some((v) => v.name === called)) {
      const ok = await confirm({
        title: t("store.view.replaceTitle", { name: called }),
        message: t("store.view.replaceMessage"),
        confirmLabel: t("store.view.replaceConfirm"),
        danger: true,
      });
      if (!ok) return;
    }
    await saying(() => api.saveSmartCollection(called, filter));
    await get().loadSmartCollections();
  },

  deleteSmartCollection: async (id) => {
    await saying(() => api.deleteSmartCollection(id));
    await get().loadSmartCollections();
  },
});
