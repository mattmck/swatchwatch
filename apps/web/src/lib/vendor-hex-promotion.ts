import { isThermal, type ExtraColor, type HexLabelPromoteResponse, type HexLabelQueueItem } from "swatchwatch-shared";

/**
 * "Promote to vendor hex" (#321, decision D12): what the admin labeler offers for a shade.
 *
 * - `none`: no saved label, or it is flagged unreliable / has no hex. Nothing to promote.
 * - `available`: a saved, approved label that is not promoted.
 * - `promoted`: `vendor_hex` is this label's hex.
 * - `stale`: an admin set `vendor_hex`, and the saved label says something newer: it was re-saved with
 *   another hex or another second color, or it is not the label the hex came from. Promote updates both.
 * - `orphaned`: an admin set `vendor_hex` and there is no label to promote: its label was deleted, or the
 *   color was typed in shade review (#1158). Only Undo is offered.
 */
export type VendorHexPromotionState =
  | { kind: "none" }
  | { kind: "available"; labelId: string; hex: string }
  | { kind: "promoted"; labelId: string; hex: string; previous: string | null }
  | { kind: "stale"; labelId: string; hex: string; promotedHex: string | null; previous: string | null }
  | { kind: "orphaned"; promotedHex: string | null; previous: string | null };

export function vendorHexPromotionState(item: HexLabelQueueItem): VendorHexPromotionState {
  const label = item.label;
  const promotable = label && !label.unreliable && label.hex ? { labelId: label.trainingSampleId, hex: label.hex } : null;

  if (item.vendorHexSource === "manual_label") {
    const previous = item.vendorHexPrevious;
    if (!promotable) return { kind: "orphaned", promotedHex: item.vendorHex, previous };
    const second = promotedSecondColor(item);
    const isShown = !second || (second.hex === item.extraColor?.hex && second.role === item.extraColor.role);
    const isPromoted = item.promotedLabelId === promotable.labelId && promotable.hex === item.vendorHex && isShown;
    if (isPromoted) return { kind: "promoted", ...promotable, previous };
    return { kind: "stale", ...promotable, promotedHex: item.vendorHex, previous };
  }
  return promotable ? { kind: "available", ...promotable } : { kind: "none" };
}

/** The second color a Promote of the saved label publishes with the first (#1070); only a thermal has one. */
export function promotedSecondColor(item: HexLabelQueueItem): ExtraColor | null {
  return item.label?.extraColor && isThermal(item) ? item.label.extraColor : null;
}

/** Apply a promote/undo response to the loaded queue item. Pure. */
export function applyPromotionResponse(item: HexLabelQueueItem, response: HexLabelPromoteResponse): HexLabelQueueItem {
  if (item.shadeId !== response.shadeId) return item;
  return {
    ...item,
    vendorHex: response.vendorHex,
    vendorHexSource: response.vendorHexSource,
    promotedLabelId: response.promotedLabelId,
    vendorHexPrevious: response.vendorHexPrevious,
    extraColor: response.extraColor,
    // hex_agreement is recomputed by Postgres; the next load brings the new value.
    hexAgreement: response.changed ? null : item.hexAgreement,
    flagged: response.changed ? false : item.flagged,
  };
}
