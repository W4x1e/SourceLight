import { api } from "../lib/api";
import { errorText } from "../lib/aiReady";
import type { Group } from "../bindings";
import { toast } from "../lib/dialogs";
import { t } from "../i18n";
import type { DevelopInfo, EditStack, Photo } from "../types";
import { developPhotos } from "./onScreen";
import type { Slice, State } from "./types";

/**
 * Develop: the photo open in it, its edit, and the actions that change the edit.
 */

/** The photos opened in Develop since it last closed, for `closeDevelop`. */
const developTouched = new Set<number>();

/** The photo the core has open, as far as its answers say, and how many opens
 *  it hasn't answered. They part from the page's when one photo opens after the
 *  next was asked for: its answer is dropped, but the core is on it. */
let coreOn: number | null = null;
let opening = 0;
/** Opens are numbered, since their answers can arrive out of order. */
let opens = 0;
let coreOpen = 0;
/** The return to the photo on screen under way, if one is — see `realign`. */
let returning: Promise<void> | null = null;
/** Changes waiting for it. The page keeps what they made of the edit. */
let waiting = 0;

/** Whether an open failed only because a later one, or closing, came after it. */
const wasOvertaken = (e: unknown): boolean => String(e).includes("superseded by a later open");

/** Whether the core refused a change because it no longer has the photo open. */
const wasRefused = (e: unknown): boolean => 
  String((e as { english?: string } | null)?.english).includes("isn't the one open");

/** The stack fields the full "Auto" writes — shared by the toggle logic and the
 *  button's active-state check so the two can't disagree about what "on" means. */
export const AUTO_FIELDS: (keyof EditStack)[] = [
  "exposure",
  "whites",
  "blacks",
  "highlights",
  "shadows",
  "warmth",
  "tint",
];

/**
 * Whether Develop is on screen: open on a photo, or opening its first one,
 * the raw still decoding (a second or more). What stands aside for Develop
 * asks this rather than `develop !== null`, so it is there the moment it is
 * asked for, and the library's keys stop acting under it then too. It used to
 * appear only once the photo had decoded, with nothing to say a key had been
 * pressed in the seconds before.
 */
export function developShown(s: Pick<State, "develop" | "developWanted">): boolean {
  return s.develop !== null || s.developWanted !== null;
}

export interface DevelopSlice {
  /** Develop's copied settings: the edit as it was when copied, and
   *  which parts — kept here so they outlive Develop. */
  settingsClipboard: { stack: EditStack; groups: Group[] } | null;
  setSettingsClipboard: (c: { stack: EditStack; groups: Group[] } | null) => void;
  /** The photo open in Develop before the current one, for "Paste previous". */
  previousDevelopId: number | null;
  setPreviousDevelopId: (id: number | null) => void;

  /** The answer `develop` came from, when it was to `adjust`, and the edit that
   *  was sent. An edit made on screen since then is newer than the answer. */
  developSaved: { info: DevelopInfo; sent: object } | null;
  /** Non-null while the develop view is open. */
  develop: DevelopInfo | null;
  developError: string | null;
  /** Set while a full "Auto" is applied and untouched, holding the pre-auto and
   *  post-auto stacks so clicking Auto again can toggle it back off. Cleared the
   *  moment the auto-owned fields are edited by hand. */
  autoActive: { before: EditStack; after: EditStack } | null;
  /** Replaces the develop state after a command that returns fresh info, if
   *  that photo is still the one on screen. */
  setDevelopInfo: (info: DevelopInfo) => void;
  /** The photo Develop was last asked to open, which may not be open yet:
   *  stepping goes on from it, and a slower answer for another is dropped. */
  developWanted: number | null;
  /** Opens a photo. `from` is the set to step through, when it isn't what the
   *  grid or the Lightbox is showing: Cull's picks, in Cull's order. */
  openDevelop: (photoId: number, from?: Photo[] | null) => Promise<void>;
  /** The set Develop was opened from, when it isn't the grid's. */
  developSet: Photo[] | null;
  closeDevelop: () => Promise<void>;
  /** Makes a change with one of the core's own commands, on the photo on screen,
   *  and shows the answer. Every command that changes the open edit goes
   *  through here, or through `adjust`. */
  changeDevelop: (work: (photoId: number) => Promise<DevelopInfo>) => Promise<DevelopInfo | null>;
  adjust: (label: string, patch: Partial<EditStack>) => Promise<void>;
  undoDevelop: () => Promise<void>;
  redoDevelop: () => Promise<void>;
  /** Toggle full auto (tone + white balance). First click applies and remembers
   *  the pre-auto state; a second click (while untouched) reverts the auto-owned
   *  fields — a toggle rather than reaching for Undo. After a manual edit it
   *  re-applies fresh instead of reverting, so hand edits are never discarded. */
  toggleAuto: () => Promise<void>;
  /** Auto white balance only — gray-world warmth/tint from the frame's
   *  near-neutral midtones, one undoable step (no-op if too little neutral
   *  reference). Lives in the White Balance panel; a plain apply, not a toggle. */
  autoWb: () => Promise<void>;
  /** White balance from a point the user says is grey, in framed UV. */
  pickWb: (x: number, y: number) => Promise<void>;
  resetDevelop: () => Promise<void>;
  /** Keeps the current edits as a virtual copy beside the original, puts the
   *  original back to how it was when opened, and moves Develop onto the copy.
   *  Reloads so the copy appears in the grid. There is no plain "save": every
   *  edit is written as it is made. */
  saveDevelopAsCopy: (name: string | null) => Promise<void>;
}

export const createDevelopSlice: Slice<DevelopSlice> = (set, get) => {
  /** Whether an edit now would land on the photo on screen. Undo, Auto and the
   *  rest act on whatever the core has open. */
  const onScreen = (): boolean => {
    const shown = get().develop;
    return shown !== null && (coreOn === null || coreOn === shown.photoId);
  };

  /** The photo on screen, once the core has it open. Null when it hasn't and
   *  can't be brought back to it, which is said, with what is on screen put
   *  back to what is saved: the slider moved, and nothing kept it. */
  const ready = async (): Promise<number | null> => {
    const shown = get().develop?.photoId;
    if (shown === undefined) return null;
    if (!onScreen()) {
      waiting += 1;
      try {
        await realign();
      } finally {
        waiting -= 1;
      }
    }
    const now = get().develop;
    if (now?.photoId !== shown) return null;
    if (onScreen()) return shown;
    set({ develop: { ...now }, developSaved: null, developError: t("store.develop.notKept") });
    return null;
  };

  /** Makes a change to the open edit and shows the answer, unless Develop has
   *  closed or gone on to another photo since: Escape straight after Undo
   *  used to bring Develop back with nothing open in it. */
  const change = async (
    work: (photoId: number) => Promise<DevelopInfo>,
    failed: (e: unknown) => void = (e) => set({ developError: errorText(e) }),
    sent: object | null = null,
  ): Promise<DevelopInfo | null> => {
    // Straight away when the core is on it, so changes go in the order made.
    const from = onScreen() ? get().develop!.photoId : await ready();
    if (from === null) return null;
    try {
      const info = await work(from);
      if (get().develop?.photoId !== from) return null;
      set({ develop: info, developError: null, developSaved: sent && { info, sent } });
      return info;
    } catch (e) {
      // Refused because the next photo opened first. Its banner is about that
      // photo, so this is said apart, or the change went without a word.
      if (wasRefused(e)) toast(errorText(e), "error");
      else if (get().develop?.photoId === from) failed(e);
      return null;
    }
  };

  /** A photo opened from outside every list on screen still has a name, which
   *  its title and its export take. */
  const nameStray = async (photoId: number): Promise<void> => {
    if (developPhotos(get()).some((p) => p.id === photoId)) return;
    try {
      const found = await api.getPhotosByIds([photoId]);
      if (get().develop?.photoId === photoId && found.length > 0) set({ developSet: found });
    } catch (e) {
      console.error("could not look up the photo in Develop", e);
    }
  };

  /** Brings the core back to the photo on screen once nothing is opening. The
   *  photo after it was passed over and the one after that wouldn't open, so
   *  the core was left on a photo nobody can see, taking its edits. */
  const realign = (): Promise<void> => {
    returning ??= goBack().finally(() => (returning = null));
    return returning;
  };
  const goBack = async (): Promise<void> => {
    const shown = get().develop?.photoId;
    if (opening > 0 || shown === undefined || coreOn === null || coreOn === shown) return;
    opening += 1;
    const mine = ++opens;
    let overtaken = false;
    try {
      const back = await api.openDevelop(shown);
      if (!developShown(get())) {
        // Closed while it was opening.
        void api.closeDevelop();
        return;
      }
      if (mine > coreOpen) {
        coreOpen = mine;
        coreOn = shown;
      }
      // Not over a change made while it was opening: that is about to be saved,
      // and its answer brings the photo up to date. Showing the edit as stored
      // took the change off the page, and the next one was saved without it.
      if (get().develop?.photoId === shown && waiting === 0) set({ develop: back, developSaved: null });
    } catch (e) {
      overtaken = wasOvertaken(e);
      if (!overtaken) console.error("could not return to the photo on screen", e);
    } finally {
      opening -= 1;
    }
    // Overtaken by a photo that then wouldn't open either.
    if (overtaken) await goBack();
  };

  return {
  settingsClipboard: null,
  setSettingsClipboard: (c) => set({ settingsClipboard: c }),
  previousDevelopId: null,
  setPreviousDevelopId: (id) => set({ previousDevelopId: id }),

  develop: null,
  developSaved: null,
  developError: null,
  autoActive: null,

  changeDevelop: (work) => change(work),

  setDevelopInfo: (info) => {
    if (get().develop?.photoId === info.photoId) set({ develop: info });
  },

  developWanted: null,
  developSet: null,
  openDevelop: async (photoId, from) => {
    // Going in, it takes the set it came from; stepping, it stays in it.
    // Taken now, since the Lightbox's goes as the Lightbox closes.
    const was = get();
    const set_ = from ?? (developShown(was) ? was.developSet : was.lightboxIndex !== null ? was.lightboxSet : null);
    set({ developSet: set_?.some((p) => p.id === photoId) ? set_ : null });
    // The photo asked for last wins: stepping fast asks for several
    // before the first is open, and an answer for one since passed over
    // is dropped rather than shown for a moment.
    set({ developError: null, autoActive: null, developWanted: photoId });
    opening += 1;
    const mine = ++opens;
    try {
      // Decode plus demosaic — the one slow step. Everything after this is
      // a single fullscreen pass.
      const opened = await api.openDevelop(photoId);
      if (mine > coreOpen) {
        coreOpen = mine;
        coreOn = photoId;
      }
      if (get().developWanted !== photoId) {
        // Left while it was opening: the core has it open all the same,
        // and holds automatic analysis back while it is.
        if (!developShown(get())) {
          coreOn = null;
          void api.closeDevelop();
        }
        return;
      }
      developTouched.add(photoId);
      set({ develop: opened, developError: null, lightboxIndex: null });
      void nameStray(photoId);
    } catch (e) {
      if (get().developWanted !== photoId || wasOvertaken(e)) return;
      // Said, and the photo already open stays. Stepping onto one
      // that would not open — a reader unplugged, a damaged file, a body
      // LibRaw doesn't know — closed Develop for the grid with nothing
      // said, and D on it did nothing. `developWanted` stays on it, so the
      // next step goes on from there.
      const st = get();
      const name =
        (st.searchResults ?? st.photos).find((p) => p.id === photoId)?.filename ??
        t("store.develop.thisPhoto");
      const said = t("store.develop.openFailed", { name, error: errorText(e) });
      if (st.develop) {
        set({ developError: said });
      } else {
        // Nothing open yet: Develop, there since it was asked for, goes
        // again, and the toast says why.
        set({ developError: said, developWanted: null });
        toast(said, "error");
      }
    } finally {
      opening -= 1;
      await realign();
    }
  },

  closeDevelop: async () => {
    const open = get().develop?.photoId;
    set({ develop: null, developError: null, developWanted: null, developSet: null, showDevelopExport: false });
    if (open != null) get().settleOn(open);
    coreOn = null;
    await api.closeDevelop();
    // Edits change how a photo looks in the grid once previews are
    // regenerated, and its rating, flag or tags may have moved too: only
    // the photos it opened, not the page. A copy saved on the way
    // reloaded the page when it was made.
    if (open != null) developTouched.add(open);
    const touched = [...developTouched];
    developTouched.clear();
    await get().refreshPhotos(touched);
  },

  adjust: async (label, patch) => {
    const current = get().develop;
    if (!current) return;
    const next = { ...current.stack, ...patch };
    // A new framing, with the masks and spots as they were: they are
    // carried along with the content. They used to stay put in the
    // frame while the photo moved under them.
    const reframed =
      JSON.stringify(next.geometry) !== JSON.stringify(current.stack.geometry) &&
      ((next.masks?.length ?? 0) > 0 || (next.spots?.length ?? 0) > 0) &&
      JSON.stringify(next.masks) === JSON.stringify(current.stack.masks) &&
      JSON.stringify(next.spots) === JSON.stringify(current.stack.spots);
    const save = reframed ? api.reframeDevelop : api.setDevelopStack;
    // A reframed edit comes back with its masks moved, so it replaces whatever
    // the page has.
    await change((id) => save(id, label, next), undefined, reframed ? null : patch);
  },

  undoDevelop: async () => void (await change(api.undoDevelop)),

  redoDevelop: async () => void (await change(api.redoDevelop)),

  toggleAuto: async () => {
    const dev = get().develop;
    if (!dev) return;
    const active = get().autoActive;
    // "On and untouched" → toggle off: restore just the auto-owned fields to
    // their pre-auto values, leaving any other edits made since in place.
    if (active && AUTO_FIELDS.every((f) => dev.stack[f] === active.after[f])) {
      const restored = { ...dev.stack };
      // All AUTO_FIELDS are numeric scalars; the record cast sidesteps TS's
      // (unsound) correlated-index-write check without loosening the type.
      const dst = restored as Record<string, number>;
      const src = active.before as unknown as Record<string, number>;
      for (const f of AUTO_FIELDS) dst[f] = src[f]!;
      if (await change((id) => api.setDevelopStack(id, "Auto off", restored))) set({ autoActive: null });
      return;
    }
    // Otherwise apply (fresh, snapshotting whatever's current — so a manual
    // edit since the last Auto is never discarded, just re-based).
    const before = dev.stack;
    const info = await change(api.autoAllDevelop);
    if (info) set({ autoActive: { before, after: info.stack } });
  },

  autoWb: async () => {
    // A plain apply; also clears any toggle state since warmth/tint changed.
    if (await change(api.autoWbDevelop)) set({ autoActive: null });
  },

  pickWb: async (x, y) => {
    // "Too dark to read": a hint, not a failure.
    const picked = await change(
      (id) => api.pickWbDevelop(id, x, y),
      (e) => toast(String(e), "info"),
    );
    if (picked) set({ autoActive: null });
  },

  resetDevelop: async () => {
    // The backend's own default, so a new parameter is reset too, and the
    // erases, which a stack sent from here never changes. The version
    // too: reset means "as a new photo opens", and an old stack opens
    // where it was edited, not at the camera's own brightness.
    await change(api.resetDevelop);
  },

  saveDevelopAsCopy: async (name) => {
    const original = await ready();
    if (original === null) return;
    try {
      // The session now follows the copy, so the info that comes back is
      // the copy's — its id is what the filmstrip and grid should mark.
      // `developWanted` follows too, or "Opening <original>…" stays up.
      const copy = await api.saveDevelopAsCopy(original, name);
      coreOn = copy.photoId;
      developTouched.add(copy.photoId);
      set({ develop: copy, developWanted: copy.photoId });
      // Reload so the copy is in the grid behind the overlay — the point of
      // making one is seeing it beside the original.
      await get().reload();
      // In the set Develop is stepping through too, after its original.
      const { developSet: into, searchResults } = get();
      const list = into ?? searchResults;
      if (list && !list.some((p) => p.id === copy.photoId)) {
        const [made] = await api.getPhotosByIds([copy.photoId]);
        const at = list.findIndex((p) => p.id === original);
        if (made && get().develop?.photoId === copy.photoId) {
          set({ developSet: [...list.slice(0, at + 1), made, ...list.slice(at + 1)] });
        }
      }
      toast(
        name ? t("store.develop.copySavedNamed", { name }) : t("store.develop.copySaved"),
        "success",
      );
    } catch (e) {
      set({ developError: String(e) });
    }
  },
  };
};
