import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const reading = vi.hoisted(() => ({}) as Record<string, (preview: unknown) => void>);
vi.mock("../lib/api", () => ({
  api: {
    importSources: vi.fn(async () => [
      { path: "E:/", label: "Card one" },
      { path: "F:/", label: "Card two" },
    ]),
    importPreview: vi.fn((source: string) => new Promise((r) => (reading[source] = r))),
    listIptcTemplates: vi.fn(async () => []),
    folderExists: vi.fn(async () => true),
    importRun: vi.fn(),
    finishShootBackup: vi.fn(async () => ({ backedUp: 12, failed: [] })),
    getPhotos: vi.fn(async () => []),
    listShoots: vi.fn(async () => []),
  },
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { api } from "../lib/api";
import { useStore } from "../store";
import ImportDialog from "./ImportDialog";

const preview = (files: number, already: number) => ({
  files,
  already,
  bytes: 1,
  days: [],
  unreadable: [],
  leftBehind: { videos: 0, audio: 0, other: 0, examples: [] },
});

afterEach(() => act(() => useStore.setState({ showImport: false })));

it("never shows one card's counts under another", async () => {
  useStore.setState({
    showImport: true,
    libraryFolders: { folders: [{ id: 1, path: "/photos", online: true, photos: 0, missing: 0 }], unfiled: 0 } as never,
  });
  render(<ImportDialog />);
  await act(async () => {});
  fireEvent.click(screen.getByTitle("F:/"));
  // The second card is read first; the first, all imported already, after it.
  await act(async () => reading["F:/"]!(preview(12, 0)));
  await act(async () => reading["E:/"]!(preview(300, 300)));
  expect(screen.queryByText(/300/)).toBeNull();
  expect(screen.getAllByText(/12/).length).toBeGreaterThan(0);
});

it("never calls the card safe while photos it held already are off the backup", async () => {
  const held = "E:/DCIM/OLD.ARW";
  const outcome = {
    copied: 12,
    skipped: 1,
    failed: [],
    unreadable: [],
    notReached: [],
    leftBehind: preview(0, 0).leftBehind,
    stopped: false,
    folders: [],
    shootId: 7,
  };
  const waiting = { notBackedUp: [{ path: held, reason: "full" }], heldNotBackedUp: [held] };
  vi.mocked(api.importRun)
    .mockResolvedValueOnce({ ...outcome, ...waiting })
    .mockResolvedValueOnce({ ...outcome, copied: 0, shootId: null, ...waiting })
    .mockResolvedValueOnce({ ...outcome, copied: 0, shootId: null, notBackedUp: [], heldNotBackedUp: [] });
  useStore.setState({
    showImport: true,
    libraryFolders: { folders: [{ id: 1, path: "/photos", online: true, photos: 0, missing: 0 }], unfiled: 0 } as never,
    importSettings: { ...useStore.getState().importSettings, backup: "/backup" },
    refreshFolders: async () => {},
    runScan: async () => {},
  });
  render(<ImportDialog />);
  await act(async () => {});
  await act(async () => reading["E:/"]!(preview(13, 1)));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Import 12/ })));
  const finish = () => screen.queryByRole("button", { name: "Finish the backup" });
  // The shoot's own photos are on the backup now; the one from before is not.
  await act(async () => void fireEvent.click(finish()!));
  expect(api.importRun).toHaveBeenLastCalledWith(expect.objectContaining({ only: [held], backup: "/backup" }));
  expect(screen.queryByText(/safe to format/i)).toBeNull();
  await act(async () => void fireEvent.click(finish()!));
  expect(finish()).toBeNull();
  expect(screen.getByText(/safe to format/i)).toBeTruthy();
});
