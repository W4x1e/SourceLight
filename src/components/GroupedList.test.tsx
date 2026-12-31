import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ api: {} }));
vi.mock("../lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }));

import { useStore } from "../store";
import GroupedList from "./GroupedList";

const file = vi.fn(async () => {});
const choose = vi.fn();
/** What the pointer is over; jsdom lays nothing out. */
let under: Element | null = null;

const drag = (from: HTMLElement, to: Element | null) => {
  fireEvent.pointerDown(from, { button: 0, clientX: 10, clientY: 10 });
  under = to;
  act(() => void window.dispatchEvent(new MouseEvent("pointermove", { clientX: 10, clientY: 60 })));
  act(() => void window.dispatchEvent(new MouseEvent("pointerup", { clientX: 10, clientY: 60 })));
  fireEvent.click(from);
};

/** Filing a collection in a group, with the pointer alone. */
describe("GroupedList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.elementFromPoint = () => under;
    useStore.setState({ collectionGroups: [{ id: 5, name: "Books" }] as never, setCollectionGroup: file });
    render(
      <>
        <GroupedList
          items={[{ id: 1, name: "Summer" }, { id: 2, name: "Winter", groupId: 5 }]}
          smart={false}
          renderItem={(c) => <button onClick={() => choose(c.id)}>{c.name}</button>}
        />
        <GroupedList items={[{ id: 9, name: "Picks" }]} smart renderItem={(v) => <button>{v.name}</button>} />
      </>,
    );
  });
  afterEach(cleanup);

  it("files a row dropped on a group, without choosing it", () => {
    drag(screen.getByText("Summer"), screen.getAllByText("Books")[0]!);
    expect(file).toHaveBeenCalledWith(1, false, 5);
    expect(choose).not.toHaveBeenCalled();
  });

  it("takes one out when dropped on the top level", () => {
    drag(screen.getByText("Winter"), screen.getByText("Summer"));
    expect(file).toHaveBeenCalledWith(2, false, null);
  });

  it("does nothing off the list, on the other list, or where it already is", () => {
    drag(screen.getByText("Summer"), null);
    drag(screen.getByText("Summer"), screen.getByText("Picks"));
    drag(screen.getByText("Winter"), screen.getAllByText("Books")[0]!);
    expect(file).not.toHaveBeenCalled();
  });

  it("still chooses a row that is only clicked", () => {
    fireEvent.pointerDown(screen.getByText("Summer"), { button: 0, clientX: 10, clientY: 10 });
    act(() => void window.dispatchEvent(new MouseEvent("pointerup", { clientX: 11, clientY: 10 })));
    fireEvent.click(screen.getByText("Summer"));
    expect(choose).toHaveBeenCalledWith(1);
  });
});
