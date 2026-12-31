import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const answers = vi.hoisted(() => [] as ((photos: unknown[]) => void)[]);
vi.mock("../lib/api", () => ({
  api: { getPhotos: vi.fn(() => new Promise((r) => answers.push(r))) },
  fileUrl: (p: string) => p,
}));

import { EMPTY_FILTER } from "../types";
import PhotoSet from "./PhotoSet";

it("shows the place chosen last, whichever answer comes last", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const place = (id: number, title: string) => (
    <PhotoSet title={title} backLabel="Places" filter={places[id]!} onBack={() => {}} />
  );
  const places = [1, 2].map((id) => ({ ...EMPTY_FILTER, placeIds: [id] }));
  const { rerender } = render(place(0, "Skye"));
  rerender(place(1, "Leith"));
  await act(async () => answers[1]!([{ id: 1 }]));
  await act(async () => answers[0]!([{ id: 2 }, { id: 3 }]));
  expect(screen.getByText("1 photo")).toBeTruthy();
  vi.unstubAllGlobals();
});
