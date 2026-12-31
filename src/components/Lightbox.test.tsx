import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const photo = vi.hoisted(() => (id: number) => ({
  id, filename: `p${id}.arw`, path: `/p${id}.arw`, subjects: ["fox"], rating: 0, flag: 0, colorLabel: 0, variant: 0, width: 6, height: 4, captureDate: null,
}));
vi.mock("../lib/api", () => ({
  api: {
    getPhotos: vi.fn(async () => [photo(1)]),
    getFacets: vi.fn(async () => ({})),
    getPhotosByIds: vi.fn(async (ids: number[]) => ids.map(photo)),
    photoFaces: vi.fn(async () => []),
    photoIptc: vi.fn(async () => null),
    getPhoto: vi.fn(async () => null),
    removeTag: vi.fn(async () => null),
    deletePhotos: vi.fn(async () => ({ files: 1, rows: 1, bytes: 0, kept: 0, missing: 0 })),
  },
  fileUrl: (p: string) => p,
  fullUrl: (id: number) => `full/${id}`,
}));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));
vi.mock("./ZoomableImage", () => ({ default: () => null, zoomSourceLabel: () => "" }));

import { api } from "../lib/api";
import { confirm, toast } from "../lib/dialogs";
import { useStore } from "../store";
import type { Photo } from "../types";
import Lightbox from "./Lightbox";

const photos = [1, 2].map(photo) as unknown as Photo[];
const similar = () => screen.queryByRole("button", { name: "Similar" });
const takeOff = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: /Remove.*fox/i })));

describe("Lightbox", () => {
  beforeEach(() => {
    Element.prototype.scrollTo = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useStore.setState({ photos, searchResults: null, lightboxSet: null, lightboxIndex: 0 });
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("opened from the grid, still offers Similar after a keyword is changed", async () => {
    await act(async () => void render(<Lightbox />));
    expect(similar()).toBeTruthy();
    await takeOff();
    expect(useStore.getState().lightboxSet).not.toBeNull();
    expect(similar()).toBeTruthy();
  });

  it("deletes the photo with the Delete key, once asked", async () => {
    vi.mocked(confirm).mockResolvedValue(false);
    await act(async () => void render(<Lightbox />));
    await act(async () => void fireEvent.keyDown(document.body, { key: "Delete" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.deletePhotos).not.toHaveBeenCalled();
    vi.mocked(confirm).mockResolvedValue(true);
    await act(async () => void fireEvent.keyDown(document.body, { key: "Delete" }));
    expect(api.deletePhotos).toHaveBeenCalledWith([1]);
  });

  it("opened on a person's or a place's photos, doesn't", async () => {
    useStore.setState({ lightboxSet: photos });
    await act(async () => void render(<Lightbox />));
    expect(similar()).toBeNull();
  });

  it("says why a keyword could not be taken off", async () => {
    vi.mocked(api.removeTag).mockRejectedValueOnce(new Error("the catalogue is busy"));
    await act(async () => void render(<Lightbox />));
    await takeOff();
    expect(toast).toHaveBeenCalledWith("the catalogue is busy", "error");
  });
});
