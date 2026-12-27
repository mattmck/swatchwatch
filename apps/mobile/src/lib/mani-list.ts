/**
 * The mani log's list on screen (#991): which filter the rows belong to, and what is known about
 * them. Pure, so the rules are tested: rows of one filter are never shown under another, a failed
 * load is not an empty log, and a reload keeps how far the user has scrolled.
 */
import type { Manicure } from "swatchwatch-shared";

export const MANI_PAGE_SIZE = 20;
/** `GET /api/manicures` answers at most 200 rows at once. */
const MAX_RELOAD_PAGES = 10;

export interface ManiListState {
  /** Shade id the list is limited to; "" = the whole log. */
  filter: string;
  items: Manicure[];
  total: number;
  /** Last page loaded; 0 = nothing from the server yet. */
  page: number;
  /** The rows are the saved copy. */
  saved: boolean;
  error: string | null;
}

export type ManiListAction =
  | { type: "restored"; filter: string; items: Manicure[]; total: number }
  /** `pages` > 1 only from page 1: a reload of everything on screen. */
  | { type: "loaded"; filter: string; page: number; pages?: number; items: Manicure[]; total: number }
  | { type: "failed"; filter: string; message: string }
  | { type: "removed"; id: string };

export function emptyManiList(filter: string): ManiListState {
  return { filter, items: [], total: 0, page: 0, saved: false, error: null };
}

/** The state to draw for `filter`: another filter's rows are not it, so it starts empty and loading. */
export function maniListFor(state: ManiListState, filter: string): ManiListState {
  return state.filter === filter ? state : emptyManiList(filter);
}

export function isManiListLoading(state: ManiListState): boolean {
  return state.page === 0 && !state.saved && state.error === null;
}

export function reloadPages(state: ManiListState): number {
  return Math.min(Math.max(state.page, 1), MAX_RELOAD_PAGES);
}

export function maniListReducer(state: ManiListState, action: ManiListAction): ManiListState {
  if (action.type === "removed") {
    const items = state.items.filter((mani) => mani.id !== action.id);
    return items.length === state.items.length ? state : { ...state, items, total: Math.max(0, state.total - 1) };
  }
  const current = maniListFor(state, action.filter);
  switch (action.type) {
    case "restored":
      // Never over what the server said.
      return current.page > 0 ? state : { ...current, items: action.items, total: action.total, saved: true };
    case "failed":
      return { ...current, error: action.message };
    case "loaded": {
      if (action.page === 1) {
        return { ...emptyManiList(action.filter), items: action.items, total: action.total, page: action.pages ?? 1 };
      }
      // Only onto the page before it; anything else would leave a gap.
      if (current.page !== action.page - 1) return state;
      const seen = new Set(current.items.map((mani) => mani.id));
      return {
        ...current,
        items: [...current.items, ...action.items.filter((mani) => !seen.has(mani.id))],
        total: action.total,
        page: action.page,
        error: null,
      };
    }
  }
}
