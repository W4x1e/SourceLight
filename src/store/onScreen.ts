import type { Photo } from "../types";
import type { State } from "./types";

/**
 * The photos on screen: the several lists the same photo can be in at once, and
 * changing it in all of them.
 */

type Change = (p: Photo) => Photo;

/** The changes made since each read of the catalogue still under way began. */
const reads = new Set<Change[]>();

/** Applies `change` to every copy of a photo the page holds: the grid, search
 *  results, a workspace's Lightbox or Develop set, a compare set, a slideshow. */
export function changePhotos(s: State, change: Change): Partial<State> {
  for (const since of reads) since.push(change);
  return {
    photos: s.photos.map(change),
    searchResults: s.searchResults?.map(change) ?? null,
    lightboxSet: s.lightboxSet?.map(change) ?? null,
    developSet: s.developSet?.map(change) ?? null,
    compare: s.compare ? { ...s.compare, sets: s.compare.sets.map((x) => x.map(change)) } : null,
    ...(s.slideshow ? { slideshow: { photos: s.slideshow.photos.map(change) } } : {}),
  };
}

/**
 * Begins a read of the catalogue. `current` brings the rows it answers with up
 * to date with what was changed meanwhile: a star given while a reload was on
 * its way vanished when the reload landed, with the older row. `end` it however
 * it went.
 */
export function beginRead(): { current: (rows: Photo[]) => Photo[]; end: () => void } {
  const since: Change[] = [];
  reads.add(since);
  return {
    current: (rows) => (since.length === 0 ? rows : rows.map((p) => since.reduce((q, change) => change(q), p))),
    end: () => void reads.delete(since),
  };
}

/** What Develop steps through: the set it was opened from, else what the grid
 *  is showing. Always one of the arrays the store holds, never a new one. */
export function developPhotos(s: Pick<State, "developSet" | "searchResults" | "photos">): Photo[] {
  return s.developSet ?? s.searchResults ?? s.photos;
}
