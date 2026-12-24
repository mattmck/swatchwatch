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
 * - `label_photo`: an unknown barcode was continued with a photo of the label;
 * - `undone`: "I didn't buy another" took back the extra bottle of an `added` verdict. It is the
 *   one event that follows an outcome: subtract it from `added`.
 */
export type VerdictOutcome =
  | "shown"
  | "added"
  | "wishlisted"
  | "skipped"
  | "picked"
  | "none_of_these"
  | "label_photo"
  | "undone";

/** What the user did with a verdict: every outcome but `shown`, and `undone` which only follows `added`. */
export type VerdictEnding = Exclude<VerdictOutcome, "shown" | "undone">;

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

/**
 * `seq` is the verdict's own number in this page visit (1, 2, 3…). Its `shown` event and its
 * outcome carry the same one, so they can be paired, and it is not derived from the shade.
 */
export function verdictEvent(
  verdict: CaptureVerdict,
  outcome: VerdictOutcome,
  context: VerdictEventContext = {},
  seq = 0,
): VerdictEvent {
  return {
    name: VERDICT_EVENT,
    properties: {
      kind: verdict.kind,
      outcome,
      relationship: verdict.kind === "checked" ? verdict.relationship : null,
      barcodeEngine: context.barcodeEngine ?? null,
      frames: context.frames ?? 0,
      seq,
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
 * reports `added` / `wishlisted` when it lands, or `skipped` when it fails.
 */
export function isSavingVerdict(busy: RapidAddBusy | null): boolean {
  return busy === "finalizing" || busy === "resolving" || busy === "wishlisting" || busy === "creating";
}

export interface VerdictFunnel {
  /**
   * A verdict is shown as the answer to a scan. It gets its own id (`seq`), and showing the same
   * verdict again sends nothing. The result card after an action on a verdict ("Added to your
   * collection" after Add) is not a verdict: see `follows`.
   */
  shown(verdict: CaptureVerdict, context?: VerdictEventContext): void;
  /**
   * What the user did with `verdict`, recorded against that verdict's id whatever is on screen
   * by now: a save that lands after the next bottle's verdict is up still counts for its own
   * bottle. A verdict has at most one outcome, so a retry, a second button or a second response
   * cannot count twice. Ignored for a verdict that was never shown.
   */
  outcome(verdict: CaptureVerdict | null | undefined, outcome: VerdictEnding): void;
  /**
   * `result` is the card that replaced `verdict` after an action on it (the "counted another
   * bottle" card after Add): what happens on it belongs to `verdict`.
   */
  follows(result: CaptureVerdict, verdict: CaptureVerdict): void;
  /**
   * Finalize answered with `verdict`. A match it saved (`owned` / `added`) is the `added` outcome
   * of `acted`, the card whose Add ran finalize; with no such card finalize answered the scan and
   * saved the match in one step, so the verdict is shown and added at once. Anything else
   * (not found) is a verdict of its own.
   */
  finalized(verdict: CaptureVerdict, context: VerdictEventContext, acted: CaptureVerdict | null | undefined): void;
  /** "I didn't buy another" on `verdict` (or on its result card): once, and only after `added`. */
  undone(verdict: CaptureVerdict | null | undefined): void;
  /**
   * The user left `verdict` by a link on the card (a near-dupe's link). With nothing on its way
   * that is a skip. While a save is on its way (`saving`) the save reports the outcome instead:
   * `added` / `wishlisted` when it lands, `skipped` through `saveFailed` when it does not.
   */
  left(verdict: CaptureVerdict | null | undefined, saving: boolean): void;
  /**
   * An Add, Wishlist or create request for `verdict` failed with nothing saved. A skip when the
   * user is no longer on the card: `movedOn` (a new scan started) or they left it by a link.
   * Still on the card, nothing is sent: they can try again. A verdict already counted keeps its
   * outcome.
   */
  saveFailed(verdict: CaptureVerdict | null | undefined, movedOn: boolean): void;
}

interface VerdictRecord {
  seq: number;
  verdict: CaptureVerdict;
  context: VerdictEventContext;
  outcome: VerdictEnding | null;
  undone: boolean;
  /** Left by a link on the card while a save was on its way. */
  left: boolean;
}

/** Keeps one record per verdict shown; `track` is the telemetry `trackEvent`. */
export function createVerdictFunnel(
  track: (name: string, properties: Record<string, string | number | null>) => void,
): VerdictFunnel {
  // Keyed by the verdict object: every handler holds the verdict it acts on, and a record goes
  // away with its verdict.
  const records = new WeakMap<CaptureVerdict, VerdictRecord>();
  let shownCount = 0;
  const send = (record: VerdictRecord, outcome: VerdictOutcome) => {
    const event = verdictEvent(record.verdict, outcome, record.context, record.seq);
    track(event.name, event.properties);
  };
  const funnel: VerdictFunnel = {
    shown(verdict, context = {}) {
      if (records.has(verdict)) return;
      shownCount += 1;
      const record: VerdictRecord = { seq: shownCount, verdict, context, outcome: null, undone: false, left: false };
      records.set(verdict, record);
      send(record, "shown");
    },
    outcome(verdict, outcome) {
      const record = verdict ? records.get(verdict) : undefined;
      if (!record || record.outcome) return;
      record.outcome = outcome;
      send(record, outcome);
    },
    follows(result, verdict) {
      const record = records.get(verdict);
      if (record) records.set(result, record);
    },
    finalized(verdict, context, acted) {
      if (!savedByFinalize(verdict)) {
        funnel.shown(verdict, context);
        return;
      }
      if (acted) {
        funnel.outcome(acted, "added");
        funnel.follows(verdict, acted);
        return;
      }
      funnel.shown(verdict, context);
      funnel.outcome(verdict, "added");
    },
    undone(verdict) {
      const record = verdict ? records.get(verdict) : undefined;
      if (!record || record.outcome !== "added" || record.undone) return;
      record.undone = true;
      send(record, "undone");
    },
    left(verdict, saving) {
      const record = verdict ? records.get(verdict) : undefined;
      if (!record) return;
      if (saving) record.left = true;
      else funnel.outcome(verdict, "skipped");
    },
    saveFailed(verdict, movedOn) {
      const record = verdict ? records.get(verdict) : undefined;
      if (record && (movedOn || record.left)) funnel.outcome(verdict, "skipped");
    },
  };
  return funnel;
}
