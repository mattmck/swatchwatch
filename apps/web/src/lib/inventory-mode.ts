/**
 * Inventory mode (#533): what Rapid Add does with each result while someone goes through a bin.
 * A bottle we are sure about and that is new to them is added without a tap; everything else is held
 * for one review pass. Pure rules, no DOM or network.
 *
 * The switch is exhaustive: a new verdict kind (or relationship) fails type-checking here until it is
 * decided, and the safe answer is always `hold`.
 */
import type { CaptureVerdict } from "./capture-verdict";

/** Why a bottle waits. The order is only for reading. */
export const HOLD_REASONS = [
  /** In the collection already: another bottle, or the same one scanned again. */
  "owned",
  "wishlist",
  /** On their list as used up or given away. */
  "had_before",
  /** This run took it back: the reader is likely to say the same wrong thing again. */
  "undone",
  "near_dupe",
  /** The near-duplicate lookup did not answer. */
  "dupe_unchecked",
  /** The brand read off the bottle is not the one typed for this batch. */
  "brand_conflict",
  "pick",
  "create",
  "unknown",
  /** A barcode product that no shade belongs to: it cannot be taken back exactly. */
  "no_shade",
  "save_failed",
  "check_failed",
  /** The user has said which shade it is; one tap adds it. */
  "confirm",
] as const;

export type HoldReason = (typeof HOLD_REASONS)[number];

export interface InventoryModeContext {
  /** Whether the lookup for near-duplicates they own answered. A match is not added without it. */
  dupesChecked: boolean;
  brandConflict: boolean;
  /** Shades whose automatic add this run has taken back. */
  undoneShades?: readonly string[];
}

export type InventoryModePlan = { action: "add"; shadeId: string } | { action: "hold"; reason: HoldReason };

const hold = (reason: HoldReason): InventoryModePlan => ({ action: "hold", reason });

function assertNever(value: never): never {
  throw new Error(`Unhandled verdict: ${JSON.stringify(value)}`);
}

export function planInventoryMode(verdict: CaptureVerdict, context: InventoryModeContext): InventoryModePlan {
  switch (verdict.kind) {
    case "checked":
      switch (verdict.relationship) {
        case "owned":
          return hold("owned");
        case "wishlisted":
          return hold("wishlist");
        case "notOwned":
          if (!verdict.shadeId) return hold("no_shade");
          if (context.undoneShades?.includes(verdict.shadeId)) return hold("undone");
          if (context.brandConflict) return hold("brand_conflict");
          if (!context.dupesChecked) return hold("dupe_unchecked");
          return { action: "add", shadeId: verdict.shadeId };
        default:
          return assertNever(verdict.relationship);
      }
    case "near_dupe":
      return hold("near_dupe");
    case "pick":
      return hold("pick");
    case "create_card":
      return hold("create");
    case "unknown_barcode":
    case "add":
      return hold("unknown");
    // The older flow's finalize has saved these already, so there is nothing left to add.
    case "owned":
    case "added":
      return hold("owned");
    default:
      return assertNever(verdict);
  }
}

/** The automatic add found a row that was not there when the bottle was checked. */
export function holdReasonForExisting(status: string | undefined): HoldReason {
  if (status === "owned") return "owned";
  if (status === "wishlist") return "wishlist";
  if (status === "archived" || status === "destash") return "had_before";
  return "save_failed";
}

/** Said when the bottle is set aside ("Waiting for you: OPI Big Apple Red, on your wishlist") and on the shelf. */
export const HOLD_COPY: Record<HoldReason, string> = {
  owned: "already in your collection",
  wishlist: "on your wishlist",
  had_before: "you had this one before",
  undone: "you took this one back",
  near_dupe: "close to one you own",
  dupe_unchecked: "couldn't compare it with what you own",
  brand_conflict: "not the brand you typed",
  pick: "could be a few shades",
  create: "not in the catalog",
  unknown: "we couldn't tell what it is",
  no_shade: "needs a tap to add",
  save_failed: "adding it didn't go through",
  check_failed: "looking it up didn't go through",
  confirm: "ready to add",
};

/** "OPI — Big Apple Red" as it is said: "OPI Big Apple Red". */
export function spokenName(display: string): string {
  return display.replace(/\s+—\s+/g, " ");
}
