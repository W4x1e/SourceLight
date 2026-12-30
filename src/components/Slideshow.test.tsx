import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const renderEditedPreview = vi.hoisted(() => vi.fn());
vi.mock("../lib/fullscreen", () => ({ isFullscreen: () => Promise.resolve(true), setFullscreen: () => Promise.resolve() }));
vi.mock("../lib/api", () => ({
  fileUrl: (path: string | null | undefined) => (path ? `file:${path}` : undefined),
  fullUrl: (id: number) => `full:${id}`,
  api: { renderEditedPreview },
}));

import { useStore } from "../store";
import type { Photo } from "../types";
import Slideshow from "./Slideshow";

const RealImage = globalThis.Image;
beforeEach(() => {
  globalThis.Image = class {
    src = "";
    decode = () => Promise.resolve();
  } as never;
});
afterEach(() => {
  globalThis.Image = RealImage;
  useStore.setState({ slideshow: null });
});

const photo = (more: Partial<Photo>) =>
  ({ id: 1, filename: "a.arw", rating: 0, flag: 0, colorLabel: 0, previewPath: "preview.jpg", ...more }) as Photo;
async function shown(p: Photo) {
  useStore.setState({ slideshow: { photos: [p] } });
  const { container, unmount } = render(<Slideshow />);
  await act(() => new Promise<void>((r) => setTimeout(r, 0)));
  const src = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src")).filter(Boolean);
  unmount();
  return src;
}

it("plays an edited photo as edited, rendering it when it hasn't been", async () => {
  expect(await shown(photo({ edited: true, editedPath: "edited.jpg" }))).toEqual(["file:edited.jpg"]);
  renderEditedPreview.mockResolvedValueOnce("rendered.jpg");
  expect(await shown(photo({ edited: true, editedPath: null }))).toEqual(["file:rendered.jpg"]);
  // One that won't render is shown as the camera has it.
  renderEditedPreview.mockRejectedValueOnce(new Error("offline"));
  expect((await shown(photo({ edited: true, editedPath: null })))[0]).toMatch(/preview\.jpg|full:1/);
  expect((await shown(photo({ edited: false })))[0]).toMatch(/preview\.jpg|full:1/);
});
