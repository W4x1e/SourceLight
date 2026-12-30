import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const exportDevelop = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: () => Promise.resolve("/out/a.jpg") }));
vi.mock("../lib/api", () => ({
  fileUrl: () => "",
  api: { phoneLinkStatus: () => Promise.reject(new Error("none")), exportDevelop },
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }));

import { toast } from "../lib/dialogs";
import { DEFAULT_EXPORT, type ExportSettings } from "../lib/exportSettings";
import { useStore } from "../store";
import ExportDialog from "./ExportDialog";

const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const dialog = (open = true) => <ExportDialog open={open} onClose={() => {}} filename="a.arw" />;
const show = async (settings: Partial<ExportSettings> = {}) => {
  useStore.setState({ exportSettings: { ...DEFAULT_EXPORT, ...settings } });
  const view = render(dialog());
  await settle();
  return view;
};
const button = () => screen.getByRole("button", { name: "Export photo…" }) as HTMLButtonElement;
const size = () => useStore.getState().exportSettings.size;

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ selected: new Set(), develop: null });
});

describe("the typed long edge", () => {
  const type = (value: string) => fireEvent.change(screen.getByRole("spinbutton"), { target: { value } });

  it("is full size again when it is emptied", async () => {
    await show();
    for (const v of ["1500", "150", "15", "1", ""]) type(v);
    expect(size()).toBeNull();
    expect(button().disabled).toBe(false);
  });

  it("holds the export while it is out of range, and says so", async () => {
    await show();
    type("70000");
    expect(button().disabled).toBe(true);
    expect(screen.getByRole("spinbutton").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(/from 16 to 65,535 pixels/)).toBeTruthy();
    type("2500");
    expect(size()).toBe(2500);
    expect(button().disabled).toBe(false);
  });
});

it("holds the export while a watermark has no font, instead of leaving it off", async () => {
  await show({ wmMode: "text", wmText: { ...DEFAULT_EXPORT.wmText, text: "© Ann" } });
  expect(button().disabled).toBe(true);
  expect(screen.getByText(/The watermark needs a font/)).toBeTruthy();
  act(() => useStore.getState().setExportSettings({ wmMode: "none" }));
  expect(button().disabled).toBe(false);
});

describe("a failed export", () => {
  it("says why in the dialog, or in a toast once that is closed", async () => {
    exportDevelop.mockRejectedValueOnce(new Error("disk full"));
    const { rerender } = await show();
    fireEvent.click(button());
    await settle();
    expect(screen.getByText("Failed: disk full")).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();

    let fail!: (e: Error) => void;
    exportDevelop.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    fireEvent.click(button());
    await settle();
    rerender(dialog(false));
    fail(new Error("disk full"));
    await settle();
    expect(toast).toHaveBeenCalledWith("Failed: disk full", "error");
  });
});
