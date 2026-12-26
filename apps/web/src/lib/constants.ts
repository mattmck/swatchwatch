import { CANONICAL_FINISHES } from "swatchwatch-shared";

/**
 * Canonical finish list (re-exported from `swatchwatch-shared`, the build-time source of truth).
 * Prefer API-backed finish types via useReferenceData() for labels/ordering; keep this for
 * resilience when reference endpoints are unavailable.
 */
export const FINISHES = CANONICAL_FINISHES;

export function finishLabel(finish: string): string {
  if (!finish) return "";
  return finish.charAt(0).toUpperCase() + finish.slice(1);
}
