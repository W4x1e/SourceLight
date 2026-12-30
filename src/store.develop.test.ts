import { describe, expect, it, vi } from "vitest";

// Each open resolves when the test says so, so their order is the test's.
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
const closeDevelop = vi.fn(() => Promise.resolve());
const undoDevelop = vi.fn((_photoId: number): Promise<unknown> => Promise.resolve({ photoId: 0, frame: 2 }));
const setDevelopStack = vi.fn((photoId: number, _label: string, stack: unknown) =>
  Promise.resolve({ photoId, stack, frame: 2 }),
);
vi.mock("./lib/api", () => ({
  api: {
    undoDevelop: (photoId: number) => undoDevelop(photoId),
    getPhotosByIds: () => Promise.resolve([]),
    getPhotos: () => Promise.resolve([]),
    getFacets: () => Promise.resolve({ untagged: 0 }),
    setDevelopStack: (photoId: number, label: string, stack: unknown) => setDevelopStack(photoId, label, stack),
    openDevelop: (photoId: number) =>
      new Promise((resolve, reject) => pending.set(photoId, { resolve, reject })),
    closeDevelop: () => closeDevelop(),
    saveDevelopAsCopy: () => Promise.resolve({ photoId: 21, frame: 1 }),
  },
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { toast } from "./lib/dialogs";
import { developShown, useStore } from "./store";

const info = (photoId: number) => ({ photoId, frame: 1 }) as never;

/**
 * Stepping fast asks for several photos before the first is open:
 * the one asked for last is what Develop shows, and an answer for one passed
 * over, or the backend saying it was overtaken, changes nothing.
 */
describe("openDevelop", () => {
  it("shows the photo asked for last, whatever order the answers come in", async () => {
    const first = useStore.getState().openDevelop(1);
    const second = useStore.getState().openDevelop(2);
    expect(useStore.getState().developWanted).toBe(2);

    pending.get(2)!.resolve(info(2));
    await second;
    pending.get(1)!.resolve(info(1));
    await first;
    expect(useStore.getState().develop?.photoId).toBe(2);
  });

  it("says nothing when an open was overtaken", async () => {
    const first = useStore.getState().openDevelop(3);
    const second = useStore.getState().openDevelop(4);
    pending.get(3)!.reject("superseded by a later open");
    await first;
    pending.get(4)!.resolve(info(4));
    await second;
    expect(useStore.getState().developError).toBeNull();
    expect(useStore.getState().develop?.photoId).toBe(4);
  });
});

/** A photo that won't open says why, and doesn't throw away the one open.
 *  */
describe("a failed open", () => {
  it("keeps Develop on the open photo and says why in its banner", async () => {
    const shown = useStore.getState().openDevelop(10);
    pending.get(10)!.resolve(info(10));
    await shown;
    const failing = useStore.getState().openDevelop(11);
    pending.get(11)!.reject("the file isn't there — if it's on a drive that isn't connected, connect it");
    await failing;
    expect(useStore.getState().develop?.photoId).toBe(10);
    expect(useStore.getState().developError).toContain("isn't there");
    expect(useStore.getState().developWanted).toBe(11);
  });

  it("says why with a toast when nothing was open", async () => {
    useStore.setState({ develop: null });
    vi.mocked(toast).mockClear();
    const failing = useStore.getState().openDevelop(12);
    pending.get(12)!.reject("LibRaw could not read the file");
    await failing;
    expect(useStore.getState().develop).toBeNull();
    expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("LibRaw"), "error");
    // And Develop, up while it was opening, goes again.
    expect(developShown(useStore.getState())).toBe(false);
  });
});

/** Develop is on screen from the moment it is asked for: a raw takes a second
 *  or more to open, and nothing used to show in the meantime. */
describe("the first open", () => {
  it("shows Develop before the photo has opened", async () => {
    useStore.setState({ develop: null, developWanted: null });
    expect(developShown(useStore.getState())).toBe(false);
    const opening = useStore.getState().openDevelop(30);
    expect(useStore.getState().develop).toBeNull();
    expect(developShown(useStore.getState())).toBe(true);
    pending.get(30)!.resolve(info(30));
    await opening;
    expect(developShown(useStore.getState())).toBe(true);
    expect(useStore.getState().develop?.photoId).toBe(30);
  });

  it("closes the core's photo again when Develop was left while it opened", async () => {
    useStore.setState({ develop: null, developWanted: null });
    closeDevelop.mockClear();
    const opening = useStore.getState().openDevelop(31);
    // Escape, or Library, before the raw had decoded.
    useStore.setState({ developWanted: null });
    pending.get(31)!.resolve(info(31));
    await opening;
    expect(useStore.getState().develop).toBeNull();
    expect(closeDevelop).toHaveBeenCalledTimes(1);
  });

  it("leaves the core alone when another photo was asked for instead", async () => {
    useStore.setState({ develop: null, developWanted: null });
    closeDevelop.mockClear();
    const first = useStore.getState().openDevelop(32);
    const second = useStore.getState().openDevelop(33);
    pending.get(32)!.resolve(info(32));
    await first;
    expect(closeDevelop).not.toHaveBeenCalled();
    pending.get(33)!.resolve(info(33));
    await second;
    expect(useStore.getState().develop?.photoId).toBe(33);
  });
});

/** Saving a copy moves Develop onto it: nothing is left "opening". */
describe("saveDevelopAsCopy", () => {
  it("leaves no open pending for the original", async () => {
    const shown = useStore.getState().openDevelop(20);
    pending.get(20)!.resolve(info(20));
    await shown;
    useStore.setState({ reload: () => Promise.resolve() } as never);
    await useStore.getState().saveDevelopAsCopy(null);
    expect(useStore.getState().develop?.photoId).toBe(21);
    expect(useStore.getState().developWanted).toBe(21);
  });
});

/** The core can end up on a photo the page passed over. An edit then belongs to
 *  the photo on screen, or to none. */
describe("a photo passed over, then one that won't open", () => {
  it("puts the core back on the photo on screen before it takes an edit", async () => {
    const shown = useStore.getState().openDevelop(30);
    pending.get(30)!.resolve({ photoId: 30, frame: 1, stack: {} });
    await shown;
    pending.delete(30);

    const passed = useStore.getState().openDevelop(31);
    const failing = useStore.getState().openDevelop(32);
    pending.get(31)!.resolve({ photoId: 31, frame: 1, stack: {} });
    await passed;
    // On 31 now, with 30 on screen: Undo would have undone 31's last edit.
    undoDevelop.mockClear();
    await useStore.getState().undoDevelop();
    expect(undoDevelop).not.toHaveBeenCalled();

    pending.get(32)!.reject("damaged");
    await vi.waitFor(() => expect(pending.has(30)).toBe(true));
    pending.get(30)!.resolve({ photoId: 30, frame: 3, stack: {} });
    await failing;
    expect(useStore.getState().develop?.photoId).toBe(30);
    expect(useStore.getState().developError).toContain("damaged");

    await useStore.getState().adjust("Exposure", { exposure: 1 } as never);
    expect(setDevelopStack).toHaveBeenCalledWith(30, "Exposure", { exposure: 1 });
    await useStore.getState().undoDevelop();
    expect(undoDevelop).toHaveBeenCalledOnce();
  });
});

/** What an answer says is older than an edit made since it was asked for. The
 *  page tells by the edit that was sent. */
describe("the answer to an edit", () => {
  it("says which edit it answers, and an undo's doesn't", async () => {
    useStore.setState({ develop: { photoId: 40, frame: 1, stack: {} } as never, developWanted: 40 });
    const opened = useStore.getState().openDevelop(40);
    pending.get(40)!.resolve({ photoId: 40, frame: 1, stack: {} });
    await opened;
    const edit = { exposure: 1 } as never;
    await useStore.getState().adjust("Exposure", edit);
    const { develop, developSaved } = useStore.getState();
    expect(developSaved?.info).toBe(develop);
    expect(developSaved?.sent).toBe(edit);

    undoDevelop.mockResolvedValueOnce({ photoId: 40, frame: 3, stack: {} });
    await useStore.getState().undoDevelop();
    expect(useStore.getState().developSaved).toBeNull();
  });
});

/** The core is on 62, passed over, and 63 wouldn't open: it is asked for the
 *  photo on screen, 61, again. */
describe("the way back to the photo on screen", () => {
  const back = { photoId: 61, frame: 1, stack: {} };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const lost = async () => {
    const first = useStore.getState().openDevelop(61);
    pending.get(61)!.resolve(back);
    await first;
    pending.clear();
    void useStore.getState().openDevelop(62);
    void useStore.getState().openDevelop(63);
    pending.get(62)!.resolve(info(62));
    await settle();
    pending.get(63)!.reject("file missing");
    await settle();
    expect([...pending.keys()]).toContain(61);
  };

  it("is closed again when Develop was closed meanwhile", async () => {
    await lost();
    await useStore.getState().closeDevelop();
    closeDevelop.mockClear();
    pending.get(61)!.resolve(back);
    await settle();
    expect(useStore.getState().develop).toBeNull();
    expect(closeDevelop).toHaveBeenCalledTimes(1);
  });

  it("keeps an edit made while it is on its way", async () => {
    await lost();
    setDevelopStack.mockClear();
    const patch = { exposure: 1 };
    const edit = useStore.getState().adjust("Exposure", patch);
    expect(setDevelopStack).not.toHaveBeenCalled();
    // The stored edit never shows: the page would take the slider back to it,
    // and save the next change without this one.
    const shown: unknown[] = [];
    const stop = useStore.subscribe((s) => shown.push(s.develop));
    pending.get(61)!.resolve(back);
    await edit;
    stop();
    expect(shown).not.toContain(back);
    expect(useStore.getState().develop?.stack).toEqual(patch);
    expect(useStore.getState().developSaved?.sent).toBe(patch);
    expect(setDevelopStack).toHaveBeenCalledWith(61, "Exposure", { exposure: 1 });
    await useStore.getState().closeDevelop();
  });

  it("says so when a change comes after the next photo has opened", async () => {
    const first = useStore.getState().openDevelop(71);
    pending.get(71)!.resolve({ photoId: 71, frame: 1, stack: {} });
    await first;
    const next = useStore.getState().openDevelop(72);
    let refuse: (e: unknown) => void = () => {};
    undoDevelop.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    const undo = useStore.getState().undoDevelop();
    pending.get(72)!.resolve({ photoId: 72, frame: 1, stack: {} });
    await next;
    vi.mocked(toast).mockClear();
    refuse(Object.assign(new Error("refused"), { english: "That photo isn't the one open in Develop any more" }));
    await undo;
    expect(toast).toHaveBeenCalledWith("refused", "error");
    await useStore.getState().closeDevelop();
  });

  it("is tried again by the next edit, which is not lost in silence", async () => {
    await lost();
    pending.get(61)!.reject("drive gone");
    await settle();
    setDevelopStack.mockClear();
    const refused = useStore.getState().adjust("Exposure", { exposure: 1 });
    pending.get(61)!.reject("drive gone");
    await refused;
    expect(setDevelopStack).not.toHaveBeenCalled();
    expect(useStore.getState().developError).toContain("wasn't kept");

    const kept = useStore.getState().undoDevelop();
    pending.get(61)!.resolve(back);
    await kept;
    expect(undoDevelop).toHaveBeenLastCalledWith(61);
    expect(useStore.getState().developError).toBeNull();
    await useStore.getState().closeDevelop();
  });
});
