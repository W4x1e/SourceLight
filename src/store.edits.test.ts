import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A core like the real one: one photo open, swapped for the next before the
 * page hears of it, and a change to the edit refused for any other photo.
 */
const core = vi.hoisted(() => ({
  open: 0,
  frame: 0,
  saved: {} as Record<number, Record<string, unknown>>,
  /** Holds an answer back until the test lets it go. */
  hold: null as null | ((name: string) => Promise<void> | undefined),
  calls: [] as unknown[][],
}));
const info = vi.hoisted(() => () => ({ photoId: core.open, frame: ++core.frame, stack: core.saved[core.open] }));
const change = vi.hoisted(
  () => (name: string, next: (args: unknown[], was: Record<string, unknown>) => Record<string, unknown>) =>
    async (photoId: number, ...args: unknown[]) => {
      core.calls.push([name, photoId, ...args]);
      if (photoId !== core.open) throw new Error("another photo is open in Develop now");
      core.saved[core.open] = next(args, core.saved[core.open]!);
      const answer = info();
      await core.hold?.(name);
      return answer;
    },
);
vi.mock("./lib/api", () => ({
  api: {
    openDevelop: async (id: number) => {
      core.calls.push(["openDevelop", id]);
      await core.hold?.("decode");
      core.open = id;
      const answer = info();
      await core.hold?.("openDevelop");
      return answer;
    },
    closeDevelop: async () => {
      core.calls.push(["closeDevelop"]);
      core.open = 0;
    },
    setDevelopStack: change("setDevelopStack", ([, stack]) => stack as Record<string, unknown>),
    // Moves the masks with the content, from the frame the edit is in now.
    reframeDevelop: change("reframeDevelop", ([, stack], was) => {
      const next = stack as { geometry: { quarterTurns: number }; masks: { components: { turned: number }[] }[] };
      const by = next.geometry.quarterTurns - (was.geometry as { quarterTurns: number }).quarterTurns;
      return { ...next, masks: next.masks.map((m) => ({ ...m, components: m.components.map((c) => ({ turned: c.turned + by })) })) };
    }),
    resetDevelop: change("resetDevelop", () => ({ exposure: 0 })),
    undoDevelop: change("undoDevelop", () => ({ exposure: 0 })),
  },
}));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { toast } from "./lib/dialogs";
import { useStore } from "./store";

const st = () => useStore.getState();
/** Holds the first answer to `name`; the returned function lets it go. */
function holdFirst(name: string): () => void {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let used = false;
  core.hold = (n) => {
    if (n !== name || used) return undefined;
    used = true;
    return held;
  };
  return release;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  await tick();
  core.hold = null;
  core.calls.length = 0;
  core.saved = { 1: { exposure: 1, tag: "one" }, 2: { exposure: 0, tag: "two" } };
  vi.mocked(toast).mockClear();
  useStore.setState({
    develop: null,
    developWanted: null,
    developError: null,
    photos: [{ id: 1, filename: "one.arw" }, { id: 2, filename: "two.arw" }] as never,
    refreshPhotos: () => Promise.resolve(),
  } as never);
  await st().openDevelop(1);
});

describe("an edit made while the next photo opens", () => {
  it("never lands on the next photo, and says it wasn't made", async () => {
    const answer = holdFirst("openDevelop");
    const opening = st().openDevelop(2);
    await tick();
    // The core has swapped; the page still shows photo 1.
    expect(core.open).toBe(2);
    expect(st().develop?.photoId).toBe(1);
    await st().adjust("Exposure", { exposure: 2 });
    answer();
    await opening;
    expect(core.saved[2]).toEqual({ exposure: 0, tag: "two" });
    expect(st().develop?.stack).toEqual({ exposure: 0, tag: "two" });
    expect(vi.mocked(toast).mock.lastCall?.[0]).toContain("one.arw");
  });

  it("is saved to its own photo while that is still open", async () => {
    const decoded = holdFirst("decode");
    const opening = st().openDevelop(2);
    await st().adjust("Exposure", { exposure: 2 });
    decoded();
    await opening;
    expect(core.saved[1]).toMatchObject({ exposure: 2 });
    expect(core.saved[2]).toEqual({ exposure: 0, tag: "two" });
    expect(st().develop?.photoId).toBe(2);
  });

  it("is saved before the next photo is asked for when it came first", async () => {
    const answer = holdFirst("setDevelopStack");
    const first = st().adjust("Exposure", { exposure: 2 });
    const second = st().adjust("Contrast", { contrast: 0.3 });
    const opening = st().openDevelop(2);
    answer();
    await Promise.all([first, second, opening]);
    expect(core.saved[1]).toMatchObject({ exposure: 2, contrast: 0.3 });
    expect(st().develop?.photoId).toBe(2);
    expect(toast).not.toHaveBeenCalled();
  });

  it("is saved when Develop is left before it is answered", async () => {
    const answer = holdFirst("setDevelopStack");
    const first = st().adjust("Exposure", { exposure: 2 });
    const second = st().adjust("Contrast", { contrast: 0.3 });
    const closing = st().closeDevelop();
    expect(st().develop).toBeNull();
    answer();
    await Promise.all([first, second, closing]);
    expect(core.saved[1]).toMatchObject({ exposure: 2, contrast: 0.3 });
    expect(core.calls.at(-1)).toEqual(["closeDevelop"]);
    expect(st().develop).toBeNull();
  });
});

describe("a command pressed while the next photo opens", () => {
  it("is for the photo the filmstrip has lit", async () => {
    const decoded = holdFirst("decode");
    const opening = st().openDevelop(2);
    const reset = st().resetDevelop();
    decoded();
    await Promise.all([opening, reset]);
    expect(core.calls.filter((c) => c[0] === "resetDevelop")).toEqual([["resetDevelop", 2]]);
    expect(core.saved[1]).toEqual({ exposure: 1, tag: "one" });
  });
});

describe("one change at a time", () => {
  it("turns the masks as far as the photo when it is turned twice at once", async () => {
    core.saved[1] = { geometry: { quarterTurns: 0 }, masks: [{ components: [{ turned: 0 }] }], spots: [] };
    await st().openDevelop(1);
    const was = st().develop!.stack;
    const once = { ...was, geometry: { ...was.geometry, quarterTurns: 1 } } as typeof was;
    const twice = { ...was, geometry: { ...was.geometry, quarterTurns: 2 } } as typeof was;
    await Promise.all([st().adjust("Rotate", once, was), st().adjust("Rotate", twice, once)]);
    expect(core.saved[1]).toMatchObject({ geometry: { quarterTurns: 2 }, masks: [{ components: [{ turned: 2 }] }] });
  });

  it("keeps the masks on the photo when one's slider moves before a turn is answered", async () => {
    const mask = (name: string) => ({ name, components: [{ turned: 0 }] });
    core.saved[1] = { geometry: { quarterTurns: 0 }, masks: [mask("Sky"), mask("Face")], spots: [] };
    await st().openDevelop(1);
    const was = st().develop!.stack;
    const turned = { ...was, geometry: { ...was.geometry, quarterTurns: 1 } } as typeof was;
    const brighter = { ...was.masks![1]!, adjustments: { exposure: 1 } };
    const moved = { ...turned, masks: [was.masks![0]!, brighter] } as typeof was;
    await Promise.all([st().adjust("Rotate", turned, was), st().adjust("Exposure", moved, turned)]);
    expect(core.saved[1]!.masks).toEqual([
      { name: "Sky", components: [{ turned: 1 }] },
      { name: "Face", components: [{ turned: 1 }], adjustments: { exposure: 1 } },
    ]);
  });

  it("keeps a change that failed for the next one, and drops the banner once saved", async () => {
    core.hold = () => Promise.reject(new Error("database is locked"));
    await st().adjust("Exposure", { exposure: 2 });
    expect(st().developError).toContain("locked");
    core.saved[1] = { exposure: 1, tag: "one" };
    core.hold = null;
    await st().adjust("Contrast", { contrast: 0.3 }, { exposure: 2 });
    expect(core.saved[1]).toMatchObject({ exposure: 2, contrast: 0.3 });
    expect(st().developError).toBeNull();
  });
});

it("opens the photo again, and saves the change, once the core has lost it", async () => {
  // Its graphics device went (a driver update): it began afresh, nothing open.
  core.open = 0;
  await st().adjust("Exposure", { exposure: 2 });
  expect(core.saved[1]).toEqual({ exposure: 2, tag: "one" });
  expect(st().develop).toMatchObject({ photoId: 1, stack: { exposure: 2 } });
  expect(toast).not.toHaveBeenCalled();
});

it("leaves the grid on the photo it was on when closed", async () => {
  useStore.setState({ selected: new Set([1]), focusId: 1, anchorId: 1, searchResults: null });
  await st().openDevelop(2);
  await st().closeDevelop();
  expect(st()).toMatchObject({ focusId: 2, selected: new Set([2]) });
});

it("says why when Undo fails", async () => {
  core.hold = () => Promise.reject(new Error("database is locked"));
  await st().undoDevelop();
  expect(vi.mocked(toast)).toHaveBeenCalledWith(expect.stringContaining("database is locked"), "error");
});

it("drops an answer about a photo left since, and one older than the edit", () => {
  const shown = st().develop!;
  st().setDevelopInfo({ ...shown, photoId: 9, frame: shown.frame + 1 });
  expect(st().develop).toBe(shown);
  st().setDevelopInfo({ ...shown, frame: shown.frame - 1 });
  expect(st().develop).toBe(shown);
});

it("remembers the photo before, for Previous, across a trip to the library", async () => {
  await st().openDevelop(2);
  expect(st().previousDevelopId).toBe(1);
  await st().closeDevelop();
  core.saved[3] = {};
  await st().openDevelop(3);
  expect(st().previousDevelopId).toBe(2);
});
