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

const count = (value: number) => value.toLocaleString("en-US");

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
  const ticked = pageIds.filter((id) => chosen.has(id)).length;
  if (ticked === 0) return "none";
  return ticked === pageIds.length ? "all" : "some";
}

/** Tick the whole page, as far as `max` goes; when all of it is ticked already, untick it. */
export function togglePageSelected(selection: Selection, pageIds: readonly string[]): Selection {
  if (pageSelectionState(selection, pageIds) === "all") {
    const page = new Set(pageIds);
    return { ...selection, ids: selection.ids.filter((id) => !page.has(id)) };
  }
  return addToSelection(selection, pageIds);
}

/** Tick these too, in this order, as far as `max` goes. */
export const addToSelection = (selection: Selection, ids: readonly string[]): Selection => ({
  ...selection,
  ids: [...new Set([...selection.ids, ...ids])].slice(0, selection.max),
});

/**
 * The answer to `selectAllOffer`: `ids` are the list's, in its order. Of a list that is longer than one go they are the
 * selection, since what was ticked further down would take the place of some of "the first 250".
 */
export const selectWholeList = (selection: Selection, ids: readonly string[], total: number): Selection =>
  addToSelection(total > selection.max ? emptySelection(selection.max) : selection, ids);

/**
 * Once a whole page is ticked: the way to the rest of the list (#1134). Null while there is nothing more to tick.
 * `total`: how many the list has, over all its pages.
 */
export function selectAllOffer(
  selection: Selection,
  pageIds: readonly string[],
  total: number
): { label: string; note: string | null } | null {
  if (total <= pageIds.length || isSelectionFull(selection) || pageSelectionState(selection, pageIds) !== "all") return null;
  const { max } = selection;
  return total > max
    ? { label: `Select the first ${count(max)}`, note: `This list has ${count(total)}, and ${count(max)} is the most at once.` }
    : { label: `Select all ${count(total)}`, note: null };
}

/** Once they are ticked. `ticked`: how many of the list's `total` that is. */
export const selectedAllText = (ticked: number, total: number) =>
  ticked < total ? `The first ${count(ticked)} of ${count(total)} are ticked.` : `All ${count(total)} are ticked.`;

/** Said when the mode ended with something ticked, beside the Undo. */
export const selectionClearedText = (count: number) => (count === 1 ? "1 polish was ticked." : `${count} polishes were ticked.`);

/** "8 selected", and that it is as many as one go takes. */
export function selectionText(selection: Selection): string {
  const count = selection.ids.length;
  return isSelectionFull(selection) ? `${count} selected, the most at once` : `${count} selected`;
}
