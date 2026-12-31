import { useLayoutEffect, useRef } from "react";

/**
 * Keeps the loupe on its photo when the list under it changes. It is open by
 * place in the list, and a sync, or a photo just taken, can add one before it
 * or take one away: the next photo along would be in its place, and get the
 * pick meant for this one. It moves to where its photo is now, or, once the
 * photo has gone, is let go of.
 */
export function useKeepOpen({
  open,
  ids,
  moveTo,
  letGo,
  paused = false,
}: {
  open: number | null;
  /** The list's photos, in order; a new array when it changes. */
  ids: readonly number[] | null;
  moveTo: (i: number) => void;
  letGo: () => void;
  /** Leave it be for now, as while the photo is being edited. */
  paused?: boolean;
}) {
  const kept = useRef<{ open: number; id: number } | null>(null);
  useLayoutEffect(() => {
    if (paused || !ids) return;
    if (open === null) {
      kept.current = null;
      return;
    }
    const was = kept.current;
    const id = ids[open];
    if (was && was.open === open && was.id !== id) {
      const now = ids.indexOf(was.id);
      if (now < 0) letGo();
      else {
        kept.current = { open: now, id: was.id };
        moveTo(now);
      }
    } else if (id !== undefined) kept.current = { open, id };
    // The callbacks are read as they are when the list or the place changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ids, paused]);
}
