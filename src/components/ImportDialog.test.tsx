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
  },
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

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
