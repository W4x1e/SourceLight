import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  api: { listPeople: vi.fn(async () => []), listPlaces: vi.fn(async () => []), getPhotos: vi.fn(async () => []), getFacets: vi.fn(async () => ({})) },
  fileUrl: (p: string) => p,
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { useStore } from "../store";
import { EMPTY_FILTER } from "../types";
import CommandPalette from "./CommandPalette";
import TopBar from "./TopBar";

describe("the keys that work anywhere", () => {
  afterEach(() => act(() => useStore.setState({ filter: EMPTY_FILTER, committedFilter: EMPTY_FILTER })));

  it("work with a slider in focus, and not while text is typed", async () => {
    render(
      <>
        <input type="range" data-testid="slider" />
        <input data-testid="text" />
        <CommandPalette />
      </>,
    );
    fireEvent.keyDown(screen.getByTestId("text"), { key: "k", ctrlKey: true });
    expect(screen.queryByRole("listbox")).toBeNull();
    await act(async () => void fireEvent.keyDown(screen.getByTestId("slider"), { key: "k", ctrlKey: true }));
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("lists the photo commands only where they have a photo to act on", async () => {
    render(<CommandPalette />);
    const listed = async () => {
      await act(async () => void fireEvent.keyDown(document.body, { key: "k", ctrlKey: true }));
      const found = screen.queryByRole("option", { name: /Delete photos/ }) !== null;
      await act(async () => void fireEvent.keyDown(document.body, { key: "Escape" }));
      return found;
    };
    expect(await listed()).toBe(false);
    act(() => useStore.setState({ selected: new Set([1]) }));
    expect(await listed()).toBe(true);
    act(() => useStore.setState({ mode: "places" }));
    expect(await listed()).toBe(false);
    act(() => useStore.setState({ mode: "browse", selected: new Set() }));
  });

  it("find the search box behind a content search, with its words", async () => {
    const filter = { ...EMPTY_FILTER, semantic: "sunset" };
    useStore.setState({ filter, committedFilter: filter });
    render(
      <>
        <TopBar />
        <CommandPalette />
      </>,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox")));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("sunset");
    expect(useStore.getState().filter.semantic).toBeNull();
  });
});
