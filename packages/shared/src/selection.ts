/**
 * Select mode on a list (#1117): which rows are ticked. Pure, and it knows nothing about what is done with the
 * selection, so every action (move to a place now, start a pile later) reads the same set.
 *
 * The selection is kept in the order it was made, survives paging and filtering, and never grows past `max`.
 */
export interface Selection {
  readonly ids: readonly string[];
  readonly max: number;
}

export const emptySelection = (max: number): Selection => ({ ids: [], max });

export const isSelected = (selection: Selection, id: string) => selection.ids.includes(id);

export const isSelectionFull = (selection: Selection) => selection.ids.length >= selection.max;

/** Tick or untick one row. Ticking one more than `max` changes nothing. */
export function toggleSelected(selection: Selection, id: string): Selection {
  if (isSelected(selection, id)) return { ...selection, ids: selection.ids.filter((other) => other !== id) };
  return isSelectionFull(selection) ? selection : { ...selection, ids: [...selection.ids, id] };
}

/** How much of a page is ticked, for the "Select all on this page" box. */
export function pageSelectionState(selection: Selection, pageIds: readonly string[]): "none" | "some" | "all" {
  const chosen = new Set(selection.ids);
  const count = pageIds.filter((id) => chosen.has(id)).length;
  if (count === 0) return "none";
  return count === pageIds.length ? "all" : "some";
}

/** Tick the whole page, as far as `max` goes; when all of it is ticked already, untick it. */
export function togglePageSelected(selection: Selection, pageIds: readonly string[]): Selection {
  if (pageSelectionState(selection, pageIds) === "all") {
    const page = new Set(pageIds);
    return { ...selection, ids: selection.ids.filter((id) => !page.has(id)) };
  }
  return { ...selection, ids: [...new Set([...selection.ids, ...pageIds])].slice(0, selection.max) };
}

/** Said when the mode ended with something ticked, beside the Undo. */
export const selectionClearedText = (count: number) => (count === 1 ? "1 polish was ticked." : `${count} polishes were ticked.`);

/** "8 selected", and that it is as many as one go takes. */
export function selectionText(selection: Selection): string {
  const count = selection.ids.length;
  return isSelectionFull(selection) ? `${count} selected, the most at once` : `${count} selected`;
}
