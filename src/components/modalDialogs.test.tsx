import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  fileUrl: (p: string) => p,
  api: {
    insights: vi.fn(() => new Promise(() => {})),
    gpxPreview: vi.fn(() => new Promise(() => {})),
    unplacedFaces: vi.fn(() => new Promise(() => {})),
  },
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { overlayOpen } from "../lib/useEscape";
import { useStore } from "../store";
import GpxDialog from "./GpxDialog";
import InsightsView from "./InsightsView";
import ResolveDuplicatesDialog from "./ResolveDuplicatesDialog";
import UnplacedFaces from "./UnplacedFaces";

const noop = () => {};
const DIALOGS: [string, () => ReactElement][] = [
  ["Insights", () => <InsightsView />],
  ["the GPX dialog", () => <GpxDialog paths={["walk.gpx"]} onClose={noop} onDone={noop} />],
  ["Resolve all", () => <ResolveDuplicatesDialog onClose={noop} />],
  ["the unplaced faces", () => <UnplacedFaces people={[]} onChanged={noop} onClose={noop} />],
];

/** A dialog over the photos takes the keyboard, so nothing behind it can. */
describe("a dialog over the photos", () => {
  afterEach(() => act(() => useStore.setState({ showInsights: false, compare: null })));

  it.each(DIALOGS)("%s takes focus, keeps it, and silences the workspace's keys", async (_, dialog) => {
    render(<button>opener</button>);
    const opener = screen.getByRole("button", { name: "opener" });
    opener.focus();
    act(() => useStore.setState({ showInsights: true, compare: { sets: [] } as unknown as ReturnType<typeof useStore.getState>["compare"] }));

    const { unmount } = render(dialog());
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    const card = screen.getByRole("dialog");
    expect(card.getAttribute("aria-modal")).toBe("true");
    expect(card.contains(document.activeElement)).toBe(true);
    // What every workspace asks before a rating or a reject.
    expect(overlayOpen()).toBe(true);

    opener.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(card.contains(document.activeElement)).toBe(true);

    unmount();
    expect(overlayOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});
