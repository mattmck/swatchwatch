import { buildFinishOptions, finishLabel } from "swatchwatch-shared";

/** Minimal shape of a reference finish row needed for options/labels. */
export interface FinishTypeLike {
  name: string;
  displayName?: string | null;
}

export { buildFinishOptions, type FinishOption } from "swatchwatch-shared";

/** Finish names to treat as "known" (e.g. for suggestions): reference rows, else built-ins. */
export function knownFinishNames(finishTypes: readonly FinishTypeLike[] | null | undefined): string[] {
  return buildFinishOptions(finishTypes).map((option) => option.value);
}

/** Display label for a finish name: the reference `displayName` when present, else `finishLabel`. */
export function resolveFinishLabel(name: string, finishTypes?: readonly FinishTypeLike[] | null): string {
  const key = name.trim().toLowerCase();
  if (!key) return "";
  const found = finishTypes?.find((finish) => finish.name.trim().toLowerCase() === key);
  return found?.displayName?.trim() || finishLabel(name);
}
