import { api } from "../lib/api";
import { errorText } from "../lib/aiReady";
import type { Group } from "../bindings";
import { toast } from "../lib/dialogs";
import { t } from "../i18n";
import { maskComponents, type DevelopInfo, type EditStack, type Mask, type Photo } from "../types";
import { landOn } from "./selection";
import type { Slice, State } from "./types";

/**
 * Develop: the photo open in it, its edit, and the actions that change the edit.
 */

/** The photos opened in Develop since it last closed, for `closeDevelop`. */
const developTouched = new Set<number>();

/**
 * Changes to the edit go to the core one at a time, each worked out against
 * the last one's answer. Sent together, a second turn of the photo carried the
 * masks as they were before the first, and they ended up a turn behind.
 */
let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/** Sends a change when those before it have been answered — at once when there
 *  are none — then runs `land` on its answer. */
function inTurn<T>(send: () => Promise<T>, land: (answer: T) => void): Promise<void> {
  waiting += 1;
  const turn = async () => {
    let answer: T;
    try {
      answer = await send();
    } finally {
      // Before `land`, so what it shows is known to be the latest.
      waiting -= 1;
    }
    land(answer);
  };
  const mine = waiting === 1 ? turn() : last.then(turn, turn);
  last = mine.catch(() => undefined);
  return mine;
}

/** Whether a change to the edit has yet to be answered. */
export const editsPending = () => waiting > 0;

/** Waits until every change made so far is in the catalogue. */
export async function editsSettled(): Promise<void> {
  while (waiting > 0) await last;
}

/** The open under way, if one is. */
let opening: Promise<void> | null = null;

/** The photo last opened, which outlives Develop: "Previous" after a trip to
 *  the library is still the one before. */
let lastOpened: number | null = null;

/** The last answer about an edit, for a change still waiting when its photo
 *  leaves the screen. */
let answered: { photoId: number; stack: EditStack } | null = null;

/** Fields of a commit that failed, kept to go with the next: the sliders still
 *  show them. */
let unsaved: { photoId: number; fields: Partial<EditStack> } | null = null;

/** How the core refuses a change made for a photo that is no longer the open
 *  one (`check_open` in commands/common.rs). */
const isOtherPhoto = (e: unknown) => String(e).includes("another photo is open in Develop now");

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The fields of `now` that differ from `was`. */
export function changedFields<T extends Partial<EditStack>>(was: Partial<EditStack>, now: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(now).filter(([k, v]) => !same(v, was[k as keyof EditStack])),
  ) as Partial<T>;
}

/**
 * `edited`, a change to the masks `was`, made on `now`: the same masks, carried
 * to a new framing by an answer that came after the change was begun. One whose
 * shape the change left alone takes the shape it has now. A turn of the photo
 * and a mask's slider straight after put every mask back where it was before
 * the turn.
 */
export function masksOnto(edited: Mask[], was: Mask[], now: Mask[]): Mask[] {
  const rest = (m: Mask) => ({ ...m, components: null });
  if (same(was, now) || was.length !== now.length || !was.every((m, i) => same(rest(m), rest(now[i]!)))) return edited;
  return edited.map((m) => {
    const i = was.findIndex((w) => same(maskComponents(w), maskComponents(m)));
    return i < 0 ? m : { ...m, components: now[i]!.components };
  });
}

/** The photos Develop steps through and shows along its foot: the set it was
 *  opened from — a person or a place in the Lightbox, Cull's frames in
 *  its order, look-alikes, else the grid's. */
export function developPhotos(s: Pick<State, "lightboxSet" | "searchResults" | "photos">): Photo[] {
  return s.lightboxSet ?? s.searchResults ?? s.photos;
}

/** The photo a verdict in Develop is on: the one the filmstrip has lit, which
 *  may still be opening. One that wouldn't open leaves the last on screen. */
export function developSubject(s: Pick<State, "develop" | "developWanted" | "developError">): number | null {
  const shown = s.develop?.photoId ?? null;
  return s.developError !== null && shown !== null ? shown : (s.developWanted ?? shown);
}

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

  /** Non-null while the develop view is open. */
  develop: DevelopInfo | null;
  developError: string | null;
  /** Set while a full "Auto" is applied and untouched, holding the pre-auto and
   *  post-auto stacks so clicking Auto again can toggle it back off. Cleared the
   *  moment the auto-owned fields are edited by hand. */
  autoActive: { before: EditStack; after: EditStack } | null;
  /** Takes fresh info about the open photo. Dropped when it is about another,
   *  or older than what is here: erase and noise reduction answer minutes
   *  after they were asked. */
  setDevelopInfo: (info: DevelopInfo) => void;
  /** The core has no photo open though one is on screen: its graphics device
   *  was lost and it began afresh. Opens the photo again. */
  developLost: () => void;
  /** The photo Develop was last asked to open, which may not be open yet:
   *  stepping goes on from it, and a slower answer for another is dropped. */
  developWanted: number | null;
  /** Opens a photo. `from` is the set to step through, when it isn't what the
   *  grid or the Lightbox is showing: Cull's strip, in Cull's order. */
  openDevelop: (photoId: number, from?: Photo[]) => Promise<void>;
  closeDevelop: () => Promise<void>;
  /** Commits an edit. `base` is the edit it was made on, when that isn't the
   *  one here: only what differs from it is changed. */
  adjust: (label: string, patch: Partial<EditStack>, base?: Partial<EditStack>) => Promise<void>;
  /** Runs a command that changes the edit, on the photo the filmstrip has lit:
   *  once it is open, when it is still opening. `shown` is for one that belongs
   *  to the photo on screen, such as a step in its history. */
  changeEdit: (send: (photoId: number) => Promise<DevelopInfo>, shown?: "shown") => Promise<void>;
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
  const nameOf = (photoId: number) =>
    developPhotos(get()).find((p) => p.id === photoId)?.filename ?? t("store.develop.thisPhoto");

  /** Said, not dropped: the person saw the change, or pressed for it. */
  const notMade = (photoId: number) =>
    toast(t("store.develop.notMade", { name: nameOf(photoId) }), "error");

  /** Shows an answer about `photoId`'s edit, if that photo is still here. */
  const show = (photoId: number, info: DevelopInfo, also: Partial<State> = {}) => {
    answered = { photoId, stack: info.stack };
    unsaved = null;
    const { develop, developWanted } = get();
    if (develop?.photoId !== photoId) return;
    // The banner about a failed change goes with one that worked; one about a
    // photo that wouldn't open stays.
    const cleared = developWanted === null || developWanted === photoId ? { developError: null } : {};
    // Noise reduction's answer, or an AI app's edit, may have come first with
    // this change already in it.
    set({ develop: info.frame < develop.frame ? develop : info, ...cleared, ...also });
  };

  /** The photo a change asked for now is for (`changeEdit`), once it is open;
   *  null when it never was. */
  const litPhoto = async (): Promise<number | null> => {
    if (!opening) return get().develop?.photoId ?? null;
    const wanted = get().developWanted;
    while (opening) await opening;
    const { develop, developWanted, developError } = get();
    if (wanted !== null && develop?.photoId === wanted) return wanted;
    // Stepped past before it opened. One that failed to has said so.
    if (wanted !== null && developWanted !== null && developError === null) notMade(wanted);
    return null;
  };

  /** One of Develop's own actions, saying why if it fails. */
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      if (isOtherPhoto(e)) return;
      toast(t("develop.actionFailed", { error: errorText(e) }), "error");
    }
  };

  /** The photo being opened again after the core let go of it. */
  let reopening: Promise<void> | null = null;
  const reopen = (photoId: number): Promise<void> => {
    reopening ??= api
      .openDevelop(photoId)
      .then((info) => get().setDevelopInfo(info))
      .finally(() => (reopening = null));
    return reopening;
  };

  /** Whether the page is on `photoId` and going nowhere else. */
  const staying = (photoId: number) => {
    const { develop, developWanted } = get();
    return opening === null && develop?.photoId === photoId && developWanted === photoId;
  };

  /** Runs a change on `photoId`. Refused for a photo that is on screen and
   *  staying there, the core has none open: its graphics device was lost and
   *  it began afresh. The photo is opened again and the change sent again. */
  const onPhoto = async <T,>(photoId: number, send: () => Promise<T>): Promise<T> => {
    try {
      return await send();
    } catch (e) {
      if (!isOtherPhoto(e) || !staying(photoId)) throw e;
      await reopen(photoId);
      return send();
    }
  };

  const open = async (photoId: number, from?: Photo[]) => {
    // The photo asked for last wins: stepping fast asks for several
    // before the first is open, and an answer for one since passed over
    // is dropped rather than shown for a moment.
    set({
      developError: null,
      autoActive: null,
      developWanted: photoId,
      // The set of a Lightbox closed since is not what it is opened from.
      // Cull's strip where it is opened from there.
      ...(from
        ? { lightboxSet: from }
        : !developShown(get()) && get().lightboxIndex === null
          ? { lightboxSet: get().cullTarget.strip.length > 0 ? get().cullTarget.strip : null }
          : {}),
    });
    // The last photo's changes first: once this one is open they are refused.
    if (editsPending()) {
      await editsSettled();
      if (get().developWanted !== photoId) return;
    }
    try {
      // Decode plus demosaic — the one slow step. Everything after this is
      // a single fullscreen pass.
      const opened = await api.openDevelop(photoId);
      if (get().developWanted !== photoId) {
        // Left while it was opening: the core has it open all the same,
        // and holds automatic analysis back while it is.
        if (get().developWanted === null && get().develop === null) void api.closeDevelop();
        return;
      }
      developTouched.add(photoId);
      const previous = lastOpened !== null && lastOpened !== photoId ? { previousDevelopId: lastOpened } : {};
      lastOpened = photoId;
      // Its sliders show the edit as saved, not a change that failed before.
      unsaved = null;
      set({ develop: opened, lightboxIndex: null, ...previous });
    } catch (e) {
      if (get().developWanted !== photoId || String(e).includes("superseded by a later open")) return;
      // Said, and the photo already open stays. Stepping onto one
      // that would not open — a reader unplugged, a damaged file, a body
      // LibRaw doesn't know — closed Develop for the grid with nothing
      // said, and D on it did nothing. `developWanted` stays on it, so the
      // next step goes on from there.
      const said = t("store.develop.openFailed", { name: nameOf(photoId), error: errorText(e) });
      if (get().develop) {
        set({ developError: said });
      } else {
        // Nothing open yet: Develop, there since it was asked for, goes
        // again, and the toast says why.
        set({
          developError: said,
          developWanted: null,
          ...(get().lightboxIndex === null ? { lightboxSet: null } : {}),
        });
        toast(said, "error");
      }
    }
  };

  return {
    settingsClipboard: null,
    setSettingsClipboard: (c) => set({ settingsClipboard: c }),
    previousDevelopId: null,

    develop: null,
    developError: null,
    autoActive: null,

    setDevelopInfo: (info) => {
      const shown = get().develop;
      if (shown?.photoId !== info.photoId || info.frame < shown.frame) return;
      set({ develop: info });
    },

    developLost: () => {
      const photoId = get().develop?.photoId;
      if (photoId === undefined || !staying(photoId)) return;
      reopen(photoId).catch((e) => {
        if (staying(photoId)) set({ developError: errorText(e) });
      });
    },

    developWanted: null,
    openDevelop: (photoId, from) => {
      const mine = open(photoId, from);
      opening = mine;
      void mine.finally(() => {
        if (opening === mine) opening = null;
      });
      return mine;
    },

    closeDevelop: async () => {
      const left = get().develop?.photoId;
      set({
        showDevelopExport: false,
        ...landOn(get(), left),
        develop: null,
        developError: null,
        developWanted: null,
        // Its set was the Lightbox's, unless that is still open beneath.
        ...(get().lightboxIndex === null ? { lightboxSet: null } : {}),
      });
      // A change still on its way is saved before its photo is let go.
      if (editsPending()) await editsSettled();
      // Unless a photo was opened meanwhile, which has replaced this one.
      if (get().developWanted === null) await api.closeDevelop();
      // Edits change how a photo looks in the grid once previews are
      // regenerated, and its rating, flag or tags may have moved too: only
      // the photos it opened, not the page. A copy saved on the way
      // reloaded the page when it was made.
      if (left != null) developTouched.add(left);
      const touched = [...developTouched];
      developTouched.clear();
      await get().refreshPhotos(touched);
    },

    adjust: async (label, patch, base) => {
      const from = get().develop;
      if (!from) return;
      const { photoId } = from;
      const changed = changedFields(base ?? from.stack, patch);
      try {
        await inTurn(
          () => {
            const shown = get().develop;
            const now =
              shown?.photoId === photoId ? shown.stack : answered?.photoId === photoId ? answered.stack : from.stack;
            const next = { ...now, ...(unsaved?.photoId === photoId ? unsaved.fields : {}), ...changed };
            if (changed.masks) next.masks = masksOnto(changed.masks, (base ?? from.stack).masks ?? [], now.masks ?? []);
            // A new framing, with the masks and spots as they were: they are
            // carried along with the content. They used to stay put in the
            // frame while the photo moved under them.
            const reframed =
              !same(next.geometry, now.geometry) &&
              ((next.masks?.length ?? 0) > 0 || (next.spots?.length ?? 0) > 0) &&
              same(next.masks, now.masks) &&
              same(next.spots, now.spots);
            return onPhoto(photoId, () =>
              reframed ? api.reframeDevelop(photoId, label, next) : api.setDevelopStack(photoId, label, next),
            );
          },
          (info) => show(photoId, info),
        );
      } catch (e) {
        if (isOtherPhoto(e)) return notMade(photoId);
        unsaved = { photoId, fields: { ...(unsaved?.photoId === photoId ? unsaved.fields : {}), ...changed } };
        if (get().develop?.photoId === photoId) set({ developError: errorText(e) });
        else toast(t("develop.actionFailed", { error: errorText(e) }), "error");
      }
    },

    changeEdit: async (send, shown) => {
      const photoId = shown ? (get().develop?.photoId ?? null) : await litPhoto();
      if (photoId === null) return;
      try {
        await inTurn(
          () => onPhoto(photoId, () => send(photoId)),
          (info) => show(photoId, info),
        );
      } catch (e) {
        if (!isOtherPhoto(e)) throw e;
        notMade(photoId);
      }
    },

    undoDevelop: () => attempt(() => get().changeEdit((id) => api.undoDevelop(id))),

    redoDevelop: () => attempt(() => get().changeEdit((id) => api.redoDevelop(id))),

    toggleAuto: () =>
      attempt(async () => {
        const photoId = await litPhoto();
        if (photoId === null) return;
        let autoActive: State["autoActive"] = null;
        let before: EditStack | null = null;
        await inTurn(
          () => {
            const dev = get().develop;
            if (dev?.photoId !== photoId) return Promise.resolve(null);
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
              return onPhoto(photoId, () => api.setDevelopStack(photoId, "Auto off", restored));
            }
            // Otherwise apply (fresh, snapshotting whatever's current — so a manual
            // edit since the last Auto is never discarded, just re-based).
            before = dev.stack;
            return onPhoto(photoId, () => api.autoAllDevelop(photoId));
          },
          (info) => {
            if (!info) return;
            if (before) autoActive = { before, after: info.stack };
            show(photoId, info, { autoActive });
          },
        );
      }),

    autoWb: () =>
      attempt(async () => {
        await get().changeEdit((id) => api.autoWbDevelop(id));
        // A plain apply; also clears any toggle state since warmth/tint changed.
        set({ autoActive: null });
      }),

    pickWb: async (x, y) => {
      if (!get().develop) return;
      try {
        await get().changeEdit((id) => api.pickWbDevelop(id, x, y), "shown");
        set({ autoActive: null });
      } catch (e) {
        // "Too dark to read": a hint, not a failure.
        toast(errorText(e), "info");
      }
    },

    // The backend's own default, so a new parameter is reset too, and the
    // erases, which a stack sent from here never changes. The version
    // too: reset means "as a new photo opens", and an old stack opens
    // where it was edited, not at the camera's own brightness.
    resetDevelop: () => attempt(() => get().changeEdit((id) => api.resetDevelop(id))),

    saveDevelopAsCopy: async (name) => {
      const original = get().develop?.photoId;
      if (original === undefined) return;
      try {
        let copy!: DevelopInfo;
        await inTurn(
          () => onPhoto(original, () => api.saveDevelopAsCopy(original, name)),
          (info) => {
            copy = info;
            // The session now follows the copy, so the info that comes back is
            // the copy's — its id is what the filmstrip and grid should mark.
            // `developWanted` follows too, or "Opening <original>…" stays up.
            developTouched.add(copy.photoId);
            lastOpened = copy.photoId;
            if (get().develop?.photoId === original) {
              // Unless the next photo has been asked for: it is on its way.
              const wanted = get().developWanted;
              const developWanted = wanted === original || wanted === null ? copy.photoId : wanted;
              set({ develop: copy, developWanted, previousDevelopId: original });
            }
          },
        );
        // Reload so the copy is in the grid behind the overlay — the point of
        // making one is seeing it beside the original.
        await get().reload();
        // And in the set Develop is stepping through, when that isn't the grid's.
        if (get().lightboxSet ?? get().searchResults) {
          const rows = await api.getPhotosByIds([copy.photoId]);
          const beside = (set: Photo[] | null) =>
            set && !set.some((p) => p.id === copy.photoId)
              ? set.flatMap((p) => (p.id === original ? [p, ...rows] : [p]))
              : set;
          set((s) => ({ lightboxSet: beside(s.lightboxSet), searchResults: beside(s.searchResults) }));
        }
        toast(
          name ? t("store.develop.copySavedNamed", { name }) : t("store.develop.copySaved"),
          "success",
        );
      } catch (e) {
        if (isOtherPhoto(e)) notMade(original);
        else set({ developError: errorText(e) });
      }
    },
  };
};
