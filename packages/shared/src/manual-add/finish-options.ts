/** The finishes a form offers (#1088): the admin-managed `finish_type` rows, with their labels. */
import { CANONICAL_FINISHES } from "../constants/finishes";

/** "holographic" → "Holographic". */
export function finishLabel(finish: string): string {
  return finish ? finish.charAt(0).toUpperCase() + finish.slice(1) : "";
}

/** One selectable finish (value = finish name sent to the API). */
export interface FinishOption {
  value: string;
  label: string;
}

/**
 * Finish options from the reference `finish_type` rows. Every reference row is included, types added through
 * the admin UI too. Falls back to the built-in finishes only when no reference rows are available.
 *
 * `extraValues` are finishes that must stay selectable even though they are not in the reference list (for
 * example a saved finish whose type was since removed); they are labeled with `finishLabel` and de-duplicated
 * case-insensitively. Sorted by label.
 */
export function buildFinishOptions(
  finishTypes: readonly { name: string; displayName?: string | null }[] | null | undefined,
  extraValues: readonly string[] = []
): FinishOption[] {
  const options: FinishOption[] = [];
  const seen = new Set<string>();
  const add = (value: string, label: string) => {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    options.push({ value, label });
  };
  if (finishTypes && finishTypes.length > 0) {
    for (const finish of finishTypes) add(finish.name, finish.displayName?.trim() || finishLabel(finish.name));
  } else {
    for (const name of CANONICAL_FINISHES) add(name, finishLabel(name));
  }
  for (const value of extraValues) add(value, finishLabel(value));
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
