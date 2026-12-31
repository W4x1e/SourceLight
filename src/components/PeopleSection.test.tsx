import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ in: { 1: [1, 2], 2: [2] } as Record<number, number[]> }));
vi.mock("../lib/api", () => ({
  api: {
    listPeople: vi.fn(async () =>
      ["Anna", "Ben"].map((name, i) => ({ id: i + 1, name, count: 1, hidden: false, coverPath: null, coverBox: null, portraitPath: null })),
    ),
    photoPeople: vi.fn(async (id: number) => who.in[id]!.map((p) => ({ id: p, manual: false }))),
    removePhotosFromPerson: vi.fn(async ([photo]: number[], person: number) => {
      who.in[photo!] = who.in[photo!]!.filter((p) => p !== person);
    }),
  },
  fileUrl: (p: string) => p,
}));

import { useStore } from "../store";
import PeopleSection from "./PeopleSection";

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

describe("PeopleSection", () => {
  it("counts the rail's people again after a change", async () => {
    const refreshExtraFacets = vi.fn(async () => {});
    const real = useStore.getState().refreshExtraFacets;
    useStore.setState({ selected: new Set([2]), focusId: 2, refreshExtraFacets });
    render(<PeopleSection />);
    await settle();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Ben/ })));
    await settle();
    expect(refreshExtraFacets).toHaveBeenCalledOnce();
    who.in[2] = [2];
    act(() => useStore.setState({ selected: new Set(), focusId: null, refreshExtraFacets: real }));
  });

  it("shows the next photo's people after a change to the one before", async () => {
    useStore.setState({ selected: new Set([1]), focusId: 1 });
    render(<PeopleSection />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Ben/ }));
    act(() => useStore.setState({ selected: new Set([2]), focusId: 2 }));
    await settle();
    expect(who.in[1]).toEqual([1]);
    expect(screen.queryByText("Anna")).toBeNull();
    expect(screen.getByText("Ben")).toBeTruthy();
    act(() => useStore.setState({ selected: new Set(), focusId: null }));
  });
});
