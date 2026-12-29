/**
 * What an add by brand and name came to (#1043, #1051, #1088), from what the API answered (`saved`) and never
 * from what was asked. Which case it is, is decided here; each app has its own words for them (web:
 * `savedMessage` in `lib/manual-add-form.ts`, Expo: `lib/saved-message.ts`).
 */
import type { PolishStatus } from "../types/inventory";
import type { Polish, PolishCreateResponse, PolishSaved } from "../types/polish";

/** `saved` of a create's answer. An API from before it had none still says whose the polish is. */
export function savedOf(created: Polish & Partial<Pick<PolishCreateResponse, "saved">>): PolishSaved {
  return created.saved ?? { as: created.ownSubmitted ? "private" : "catalog", alreadyHeld: false };
}

export type SavedCase =
  /** Only its holder can see it. */
  | { kind: "private" }
  | { kind: "catalog" }
  | { kind: "moved"; from: PolishStatus }
  /** Owned, and another list was asked: the API never takes a polish out of the collection because it was named again. */
  | { kind: "stayed-owned"; asked: PolishStatus }
  | { kind: "another-bottle" }
  /** Owned before, and nothing was added. */
  | { kind: "owned-before" }
  /** On that other list before, and nothing was added. */
  | { kind: "listed-before"; on: PolishStatus };

export function savedCase(
  polish: Pick<Polish, "status">,
  saved: PolishSaved,
  options: {
    /** The list the save asked for. */
    asked?: PolishStatus | null;
    /** The save was "Add another bottle", sent for the first time: a repeat may have added none. */
    addedBottle?: boolean;
  } = {}
): SavedCase {
  const status = polish.status ?? "owned";
  if (!saved.alreadyHeld) return { kind: saved.as };
  if (saved.movedFrom && saved.movedFrom !== status) return { kind: "moved", from: saved.movedFrom };
  if (status === "owned" && options.asked && options.asked !== "owned") return { kind: "stayed-owned", asked: options.asked };
  if (saved.anotherBottle || options.addedBottle) return { kind: "another-bottle" };
  return status === "owned" ? { kind: "owned-before" } : { kind: "listed-before", on: status };
}
