import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n";
import DatePicker from "./DatePicker";

/** The filter rail's date picker. */
describe("DatePicker", () => {
  afterEach(() => setLocale("en"));

  it("heads each column with the weekday of the dates under it", async () => {
    await setLocale("de");
    // 1 August 2026 is a Saturday.
    render(<DatePicker value="2026-08-01" onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "2026-08-01" }));
    const [head, days] = [...document.querySelectorAll(".grid-cols-7")];
    expect([...head!.children].map((d) => d.textContent).join("")).toBe("MDMDFSS");
    expect([...days!.children].findIndex((d) => d.textContent === "1")).toBe(5);
  });

  it("closes on Escape and keeps the key from the grid behind it", () => {
    // The grid clears its selection on an Escape that reaches the window.
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    render(<DatePicker value={null} onChange={() => {}} placeholder="Any" />);
    fireEvent.click(screen.getByRole("button", { name: /Any/ }));
    expect(screen.getByTitle("Previous month")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTitle("Previous month")).toBeNull();
    expect(behind).not.toHaveBeenCalled();
    window.removeEventListener("keydown", behind);
  });
});
