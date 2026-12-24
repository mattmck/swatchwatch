/**
 * `rapid_add.verdict` telemetry: one event when a scan's verdict is shown and one for what the
 * user then did with it, so the add rate can be read per verdict kind
 * (`outcome == "added"` over `outcome == "shown"`).
 *
 * Counts and enums only: no shade, brand or user data goes into the event.
 */
import type { CaptureVerdict } from "./capture-verdict";
import type { RapidAddBusy } from "./rapid-add-flow";

export const VERDICT_EVENT = "rapid_add.verdict";

/**
 * `outcome` values (documented in docs/observability-plan.md):
 * - `shown`: the verdict appeared as the answer to a scan;
 * - `added` / `wishlisted`: the bottle went into the collection / onto the wishlist;
 * - `skipped`: the user moved on (Scan next, Cancel, a dupe link) without saving anything;
 * - `picked` / `none_of_these`: the answer to a "Which one is it?" list (the verdict that follows
 *   is shown, and reports, on its own);
 * - `label_photo`: an unknown barcode was continued with a photo of the label.
 */
export type VerdictOutcome =
  | "shown"
  | "added"
  | "wishlisted"
  | "skipped"
  | "picked"
  | "none_of_these"
  | "label_photo";

/** What the scan looked like when the verdict was shown. */
export interface VerdictEventContext {
  /** Engine of the on-device barcode read, when the scan had one. */
  barcodeEngine?: string | null;
  /** Photos taken for the scan. */
  frames?: number;
}

export interface VerdictEvent {
  name: typeof VERDICT_EVENT;
  properties: Record<string, string | number | null>;
}

export function verdictEvent(
  verdict: CaptureVerdict,
  outcome: VerdictOutcome,
  context: VerdictEventContext = {},
): VerdictEvent {
  return {
    name: VERDICT_EVENT,
    properties: {
      kind: verdict.kind,
      outcome,
      relationship: verdict.kind === "checked" ? verdict.relationship : null,
      barcodeEngine: context.barcodeEngine ?? null,
      frames: context.frames ?? 0,
    },
  };
}

/**
 * The finalize step already saved the bottle (`owned` counted one more, `added` is new), so the
 * verdict is its own outcome. Every other kind waits for the user.
 */
function savedByFinalize(verdict: CaptureVerdict): boolean {
  return verdict.kind === "owned" || verdict.kind === "added";
}

/**
 * An Add, Wishlist or create request for the verdict is still on its way (`resolving`: finalize
 * saved it and its result is loading). "Scan next" tapped meanwhile is not a skip: the request
 * reports `added` / `wishlisted` when it lands.
 */
export function isSavingVerdict(busy: RapidAddBusy | null): boolean {
  return busy === "finalizing" || busy === "resolving" || busy === "wishlisting" || busy === "creating";
}

export interface VerdictFunnel {
  /**
   * A verdict is shown as the answer to a scan. The result card that follows an action on a
   * verdict ("Added to your collection" after Add) is not a new verdict: when it comes from
   * finalize it is passed here and reported as the `added` outcome of the card that was tapped.
   */
  shown(verdict: CaptureVerdict, context?: VerdictEventContext): void;
  /**
   * What the user did with `verdict`. Reported once: ignored unless `verdict` is the one still
   * waiting, so a retry, a second button or a late response cannot count twice.
   */
  outcome(verdict: CaptureVerdict | null | undefined, outcome: Exclude<VerdictOutcome, "shown">): void;
}

/** Tracks the verdict waiting for its outcome; `track` is the telemetry `trackEvent`. */
export function createVerdictFunnel(
  track: (name: string, properties: Record<string, string | number | null>) => void,
): VerdictFunnel {
  let waiting: { verdict: CaptureVerdict; context: VerdictEventContext } | null = null;
  const send = (verdict: CaptureVerdict, outcome: VerdictOutcome, context: VerdictEventContext) => {
    const event = verdictEvent(verdict, outcome, context);
    track(event.name, event.properties);
  };
  return {
    shown(verdict, context = {}) {
      if (!savedByFinalize(verdict)) {
        send(verdict, "shown", context);
        waiting = { verdict, context };
        return;
      }
      if (waiting) {
        // Add on a card that goes through finalize (a barcode SKU, the legacy path): this is that
        // card's result, so the add is its outcome and no second verdict is counted.
        const acted = waiting;
        waiting = null;
        send(acted.verdict, "added", acted.context);
        return;
      }
      // Finalize answered the scan and saved the match in one step.
      send(verdict, "shown", context);
      send(verdict, "added", context);
    },
    outcome(verdict, outcome) {
      if (!verdict || waiting?.verdict !== verdict) return;
      const { context } = waiting;
      waiting = null;
      send(verdict, outcome, context);
    },
  };
}
