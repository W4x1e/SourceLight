import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/dialogs", () => ({ confirm: vi.fn(), toast: vi.fn() }));

import { DEFAULT_KEYMAP } from "../lib/keymap";
import { overlayOpen } from "../lib/useEscape";
import { useStore } from "../store";
import ShortcutsPanel from "./ShortcutsPanel";

afterEach(() => useStore.setState({ keymap: { ...DEFAULT_KEYMAP }, showShortcuts: false }));

/** Keys pressed here used to rate and reject the photos behind it. */
describe("ShortcutsPanel", () => {
  it("owns the keyboard while it is open, and gives it back as it closes", () => {
    const { rerender } = render(<ShortcutsPanel />);
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    expect(overlayOpen()).toBe(true);
    rerender(<ShortcutsPanel closing />);
    expect(overlayOpen()).toBe(false);
  });

  it("cancels a capture on Escape before it closes", () => {
    useStore.setState({ showShortcuts: true });
    render(<ShortcutsPanel />);
    const key = screen.getAllByRole("button").find((b) => b.textContent === "1")!;
    fireEvent.click(key);
    expect(key.textContent).not.toBe("1");
    act(() => void fireEvent.keyDown(document.body, { key: "Escape" }));
    expect(key.textContent).toBe("1");
    expect(useStore.getState().showShortcuts).toBe(true);
    act(() => void fireEvent.keyDown(document.body, { key: "Escape" }));
    expect(useStore.getState().showShortcuts).toBe(false);
  });

  it("still takes a new key", () => {
    render(<ShortcutsPanel />);
    const key = screen.getAllByRole("button").find((b) => b.textContent === "1")!;
    fireEvent.click(key);
    act(() => void fireEvent.keyDown(key, { key: "q" }));
    expect(useStore.getState().keymap["rate-1"]).toBe("q");
  });
});
