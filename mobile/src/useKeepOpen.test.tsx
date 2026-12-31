// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useKeepOpen } from "./useKeepOpen";

describe("useKeepOpen", () => {
  /** A sync adds a newer photo above the one open, or takes the open one
   *  away: a pick must never land on the photo that slid into its place. */
  it("follows the open photo through the list, and lets go once it has gone", () => {
    const letGo = vi.fn();
    const { result, rerender } = renderHook(
      ({ ids }) => {
        const [open, setOpen] = useState<number | null>(1);
        useKeepOpen({ open, ids, moveTo: setOpen, letGo });
        return { open, setOpen };
      },
      { initialProps: { ids: [30, 20, 10] } },
    );
    rerender({ ids: [50, 40, 30, 20, 10] });
    expect(result.current.open).toBe(3);
    expect(letGo).not.toHaveBeenCalled();
    rerender({ ids: [50, 40, 30, 10] });
    expect(letGo).toHaveBeenCalledOnce();
  });
});
