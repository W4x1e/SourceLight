import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every command, answered by the test's own `answers` or by nothing much. */
const core = vi.hoisted(() => ({
  calls: [] as unknown[][],
  answers: {} as Record<string, (...args: never[]) => Promise<unknown>>,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../lib/aiReady", () => ({
  ensureAi: () => Promise.resolve(true),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("../lib/api", () => ({
  fileUrl: () => "",
  developUrl: () => "develop://x",
  api: new Proxy(
    {},
    {
      get:
        (_, name: string) =>
        (...args: never[]) => {
          core.calls.push([name, ...args]);
          return core.answers[name]?.(...args) ?? Promise.resolve(/^list|Previews$/.test(name) ? [] : null);
        },
    },
  ),
}));

import { useStore } from "../store";
import { withStackDefaults, type EditStack } from "../types";
import Develop from "./Develop";

const photo = (id: number) => ({ id, rating: 0, flag: 0, colorLabel: 0, filename: `P${id}.ARW` }) as never;
let frame = 0;
const info = (photoId: number, stack: Partial<EditStack> = {}) =>
  ({
    photoId,
    width: 600,
    height: 400,
    stack: withStackDefaults(stack as EditStack),
    frame: ++frame,
    canUndo: true,
    canRedo: false,
    history: ["Open"],
    historyAt: 0,
    fromRaw: true,
    denoiseReady: false,
  }) as never;
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const stack = () => useStore.getState().develop!.stack;
const sent = (name: string) => core.calls.filter((c) => c[0] === name);

const RealObserver = globalThis.ResizeObserver;
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as never;
  Element.prototype.setPointerCapture = () => {};
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 100,
  } as DOMRect);
  localStorage.clear();
  core.calls.length = 0;
  core.answers = { setDevelopStack: (id: number, _: string, s: EditStack) => Promise.resolve(info(id, s)) };
  useStore.setState({
    photos: [photo(10), photo(1), photo(11)],
    searchResults: null,
    lightboxSet: null,
    selected: new Set(),
    develop: info(1),
    developWanted: 1,
    developError: null,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  globalThis.ResizeObserver = RealObserver;
});

describe("an edit begun before the last one is answered", () => {
  it("is kept when the answer arrives in the middle of it", async () => {
    const answers: (() => void)[] = [];
    core.answers.setDevelopStack = (id: number, _: string, s: EditStack) =>
      new Promise((r) => answers.push(() => r(info(id, s))));
    render(<Develop />);
    await settle();
    const contrast = screen.getByRole("slider", { name: "Contrast" });
    fireEvent.change(contrast, { target: { value: "0.1" } });
    fireEvent.pointerUp(contrast);
    const shadows = screen.getByRole("slider", { name: "Shadows" });
    fireEvent.change(shadows, { target: { value: "0.4" } });
    answers[0]!();
    await settle();
    expect((shadows as HTMLInputElement).value).toBe("0.4");
    // Let go without another move.
    fireEvent.pointerUp(shadows);
    await settle();
    expect(sent("setDevelopStack").at(-1)![3]).toMatchObject({ contrast: 0.1, shadows: 0.4 });
    answers[1]!();
    await settle();
    expect(stack()).toMatchObject({ contrast: 0.1, shadows: 0.4 });
  });

  it("is dropped when it was begun on the photo before", async () => {
    render(<Develop />);
    await settle();
    const contrast = screen.getByRole("slider", { name: "Contrast" });
    fireEvent.pointerDown(contrast);
    fireEvent.change(contrast, { target: { value: "0.5" } });
    act(() => useStore.setState({ develop: info(11), developWanted: 11 }));
    fireEvent.change(contrast, { target: { value: "0.6" } });
    fireEvent.pointerUp(contrast);
    await settle();
    expect(sent("setDevelopStack")).toEqual([]);
    // The next press is this photo's.
    fireEvent.pointerDown(contrast);
    fireEvent.change(contrast, { target: { value: "0.2" } });
    fireEvent.pointerUp(contrast);
    await settle();
    expect(sent("setDevelopStack")).toHaveLength(1);
    expect(sent("setDevelopStack")[0]!.slice(1, 2)).toEqual([11]);
  });
});

describe("the photo keys act on", () => {
  it("is the one the filmstrip has lit, still opening", async () => {
    core.answers.openDevelop = () => new Promise(() => {});
    render(<Develop />);
    await settle();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "x" });
    await settle();
    expect(sent("setFlag")).toEqual([["setFlag", [11], -1]]);
  });

  it("is the one on screen when the next would not open", async () => {
    core.answers.openDevelop = () => Promise.reject(new Error("no such file"));
    render(<Develop />);
    await settle();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await settle();
    fireEvent.keyDown(window, { key: "x" });
    await settle();
    expect(sent("setFlag")).toEqual([["setFlag", [1], -1]]);
  });

  it.each([
    ["look-alikes", { searchResults: [photo(1), photo(2)] }],
    ["the Lightbox's own set", { lightboxSet: [photo(1), photo(2)] }],
  ])("steps through %s when Develop was opened from there", async (_, set) => {
    core.answers.openDevelop = () => new Promise(() => {});
    useStore.setState(set);
    render(<Develop />);
    await settle();
    expect(screen.getByText("P1.ARW")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(useStore.getState().developWanted).toBe(2);
  });
});
