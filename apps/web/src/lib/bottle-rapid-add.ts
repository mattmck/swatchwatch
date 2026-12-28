/**
 * Pure helpers for Rapid Add's guided bottle sequence: which surface the camera asks for,
 * how a pick row and the verdicts after an Add or a create read. No DOM or network.
 */
import {
  BOTTLE_SURFACE_FRAME_TYPE,
  DEFAULT_SURFACE_PROMPTS,
  HIGH_CONFIDENCE_MAX_DISTANCE,
  MEDIUM_CONFIDENCE_MAX_DISTANCE,
  parseBottleSurface,
  type ExtraColor,
  resolvePolishFinishes,
  type BottleCameraView,
  type BottleSurface,
  type CaptureBrandConflict,
  type CaptureCheckCandidate,
  type CaptureBrandHintEcho,
  type CaptureCheckResponse,
  type CreateCardEdits,
  type CreateCardModel,
  type Polish,
  type StickyHints,
} from "swatchwatch-shared";
import {
  checkedFromNearDupe,
  verdictFromCheck,
  type AddedVerdict,
  type CaptureEvidenceSummary,
  type CaptureVerdict,
  type CheckedVerdict,
  type NearDupeVerdict,
  type OwnedVerdict,
} from "./capture-verdict";
import type { CaptureFrameEntry } from "./rapid-add-flow";

/** What the scan learned about an unmatched bottle, carried to the manual add form. */
export function bottleEvidence(check: CaptureCheckResponse, gtin?: string | null): CaptureEvidenceSummary {
  const evidence: CaptureEvidenceSummary = {};
  const code = gtin ?? check.suggestedShade?.gtin;
  if (code) evidence.gtin = code;
  if (check.suggestedShade?.brandName) evidence.brand = check.suggestedShade.brandName;
  if (check.suggestedShade?.shadeName) evidence.shadeName = check.suggestedShade.shadeName;
  return evidence;
}

/**
 * The view for a surface the user jumped to with a chip: the server's own view when it is the
 * same surface, else that surface's default prompt (the step counter stays where the sequence is).
 */
export function viewForSurface(surface: BottleSurface, base: BottleCameraView | null): BottleCameraView {
  if (base?.surface === surface) return base;
  return {
    surface,
    frameType: BOTTLE_SURFACE_FRAME_TYPE[surface],
    prompt: DEFAULT_SURFACE_PROMPTS[surface],
    hint: null,
    reason: null,
    optional: surface === "box",
    step: base?.step ?? 1,
    total: base?.total ?? 3,
  };
}

/** The sides of a bottle as the page names them: on the chips and on the photos. */
export const SURFACE_LABEL: Record<BottleSurface, string> = {
  front: "Front",
  bottom: "Bottom",
  glass: "Glass",
  box: "Box",
};

/** What a photo is called: the side it shows, else what it was taken for (a barcode, a label). */
export function photoLabel(frame: Pick<CaptureFrameEntry, "frameType" | "quality">): string {
  const surface = parseBottleSurface(frame.quality.surface);
  return surface ? SURFACE_LABEL[surface] : frame.frameType.charAt(0).toUpperCase() + frame.frameType.slice(1);
}

export type SurfaceChipStatus = "captured" | "skipped" | "open";

export function surfaceChipStatus(
  surface: BottleSurface,
  captured: readonly BottleSurface[],
  skipped: readonly BottleSurface[],
): SurfaceChipStatus {
  if (captured.includes(surface)) return "captured";
  if (skipped.includes(surface)) return "skipped";
  return "open";
}

export interface PickRowView {
  shadeId: string;
  display: string;
  hex?: string;
  finishes?: string[];
  /** Said when its color agrees with the photo of the glass; null otherwise, and without both colors. */
  extraColors?: ExtraColor[];
  colorLabel: string | null;
  ownershipLabel: string | null;
  /** Brand name, only while the typed and read brands disagree. */
  brandName: string | null;
}

function conflictBrandName(candidate: CaptureCheckCandidate, conflict: CaptureBrandConflict | null): string | null {
  if (!conflict || !candidate.brandId) return null;
  if (candidate.brandId === conflict.read.brandId) return conflict.read.name;
  if (candidate.brandId === conflict.hinted.brandId) return conflict.hinted.name;
  return null;
}

/**
 * Only when it agrees, in the matcher's own bands. The right shade is often further off (light,
 * glitter: 0.11 to 0.38 on the evaluation set), so "different" would talk the user out of it.
 */
function colorInWords(distance: number): string | null {
  if (distance <= HIGH_CONFIDENCE_MAX_DISTANCE) return "Same color as your photo";
  if (distance <= MEDIUM_CONFIDENCE_MAX_DISTANCE) return "Similar color to your photo";
  return null;
}

export function pickRowView(candidate: CaptureCheckCandidate, conflict: CaptureBrandConflict | null): PickRowView {
  const { relationship, quantity } = candidate.ownership;
  return {
    shadeId: candidate.shadeId ?? "",
    display: candidate.display,
    ...(candidate.hex ? { hex: candidate.hex } : {}),
    ...(candidate.finishes ? { finishes: candidate.finishes } : {}),
    ...(candidate.extraColors ? { extraColors: candidate.extraColors } : {}),
    colorLabel: typeof candidate.colorDistance === "number" ? colorInWords(candidate.colorDistance) : null,
    ownershipLabel:
      relationship === "owned"
        ? typeof quantity === "number" && quantity > 1
          ? `Owned × ${quantity}`
          : "Owned"
        : relationship === "wishlisted"
          ? "On wishlist"
          : null,
    brandName: conflictBrandName(candidate, conflict),
  };
}

/** The `checked` verdict for the candidate the user picked from the list. */
export function verdictFromPickedCandidate(
  check: CaptureCheckResponse,
  candidate: CaptureCheckCandidate,
): CaptureVerdict | null {
  return verdictFromCheck({ ...check, outcome: "matched", match: candidate }, null);
}

/**
 * The card's verdict after its polish was changed from somewhere else on the page (the shelf below it), or
 * null when that changes nothing the card says: "You have 1 bottle" must not stay up when there are two.
 * `restored`: the card's own extra bottle was taken back already.
 */
export function verdictForPolish(
  verdict: CaptureVerdict,
  polish: Pick<Polish, "id" | "status" | "quantity">,
  { restored = false }: { restored?: boolean } = {},
): CaptureVerdict | null {
  if (verdict.kind !== "owned" && verdict.kind !== "checked" && verdict.kind !== "near_dupe") return null;
  if (!verdict.shadeId || verdict.shadeId !== polish.id) return null;
  const quantity = polish.quantity ?? 1;
  if (verdict.kind === "owned") {
    const previousQuantity = restored ? quantity : Math.max(quantity - 1, 0);
    if (polish.status !== "owned" || previousQuantity === verdict.previousQuantity) return null;
    return { ...verdict, quantity, previousQuantity };
  }
  const relationship = polish.status === "owned" ? "owned" : polish.status === "wishlist" ? "wishlisted" : "notOwned";
  const shown = verdict.kind === "near_dupe" ? { relationship: "notOwned", quantity: undefined } : verdict;
  if (relationship === shown.relationship && (relationship !== "owned" || quantity === shown.quantity)) return null;
  const next: CheckedVerdict = { ...(verdict.kind === "near_dupe" ? checkedFromNearDupe(verdict) : verdict), relationship };
  delete next.quantity;
  delete next.wishlistedNow;
  if (relationship === "owned") next.quantity = quantity;
  return next;
}

/**
 * What "Add to collection" did, for the saved line. `before`: the polish as it was just before, null when
 * that is not known (a retry, whose first try may have been the one that added it).
 */
export function addedText(before: Pick<Polish, "status"> | null, now: Pick<Polish, "quantity">): string {
  const bottles = (now.quantity ?? 1) > 1 ? `, you have ${now.quantity} bottles` : "";
  return `${before?.status === "owned" ? "Already in" : "Added to"} your collection${bottles}`;
}

/**
 * The verdict after Add on a `checked` / near-dupe card (`updatePolish`, no finalize): an owned
 * shade becomes the "counted another bottle" verdict (with its undo), anything else is "added".
 */
export function verdictAfterBottleAdd(
  verdict: CheckedVerdict | NearDupeVerdict,
  { inventoryItemId, quantity }: Pick<Polish, "inventoryItemId" | "quantity">,
): OwnedVerdict | AddedVerdict {
  if (verdict.kind === "checked" && verdict.relationship === "owned" && inventoryItemId) {
    // Counted by the server from what there was then, which the card may not have known.
    const counted = quantity ?? (verdict.quantity ?? 0) + 1;
    const previousQuantity = counted - 1;
    return {
      kind: "owned",
      display: verdict.display,
      inventoryItemId,
      ...(verdict.shadeId ? { shadeId: verdict.shadeId } : {}),
      previousQuantity,
      quantity: counted,
      ...(verdict.hex ? { hex: verdict.hex } : {}),
      ...(verdict.finishes ? { finishes: verdict.finishes } : {}),
    };
  }
  const added: AddedVerdict = {
    kind: "added",
    display: verdict.display,
    priorOwnership: verdict.kind === "near_dupe" || verdict.relationship === "notOwned" ? "none" : "unknown",
  };
  if (quantity !== undefined) added.quantity = quantity;
  if (inventoryItemId) added.inventoryItemId = inventoryItemId;
  if (verdict.shadeId) added.shadeId = verdict.shadeId;
  if (verdict.hex) added.hex = verdict.hex;
  if (verdict.finishes) added.finishes = verdict.finishes;
  return added;
}

/**
 * The verdict after the create card's save, from what the server did: "added" with the count there is now
 * (more than one when the user had the polish, #1017), or a wishlisted `checked` card. The saved line says
 * it and takes it back (`undoCaptureSave`). `asked`: what the user tapped. A Wishlist that found the polish
 * owned left it alone.
 */
export function verdictAfterCreate(
  created: Pick<Polish, "id" | "inventoryItemId"> & Partial<Pick<Polish, "quantity" | "finish" | "finishes">>,
  card: CreateCardModel,
  edits: CreateCardEdits,
  status: "owned" | "wishlist",
  asked: "owned" | "wishlist" = status,
): CheckedVerdict | AddedVerdict {
  const display = `${edits.brand.trim()} — ${edits.shadeName.trim()}`;
  const shadeId = String(created.id);
  // The finish that was saved, not the one picked: an existing shade keeps its own (#224).
  const finishes = resolvePolishFinishes(created);
  const look = { ...(edits.hex ? { hex: edits.hex } : {}), ...(finishes.length > 0 ? { finishes } : {}) };
  if (status === "wishlist") {
    return {
      kind: "checked",
      relationship: "wishlisted",
      display,
      shadeId,
      ...look,
      gtin: card.gtin ?? "",
      wishlistedNow: true,
    };
  }
  return {
    kind: "added",
    display,
    shadeId,
    ...look,
    ...(created.inventoryItemId ? { inventoryItemId: String(created.inventoryItemId) } : {}),
    ...(typeof created.quantity === "number" ? { quantity: created.quantity } : {}),
    priorOwnership: asked === "owned" ? "none" : "unknown",
  };
}

/**
 * A start response's brand echo belongs to the batch only while it answers the brand the batch
 * still has (typed or canonical); an echo for a brand the user has since replaced is ignored.
 */
export function echoMatchesBatch(hints: StickyHints, echo: CaptureBrandHintEcho): boolean {
  const raw = echo.raw.trim().toLowerCase();
  return [hints.brand, hints.brandCanonical].some((brand) => brand?.trim().toLowerCase() === raw);
}

// ---------------------------------------------------------------------------
// "What we've read" panel
// ---------------------------------------------------------------------------

/** The panel's rows are shared with the Expo app (`packages/shared/src/capture/read-panel.ts`). */
export { readPanelRows, type ReadPanelRow } from "swatchwatch-shared";

export interface SavedNotice {
  text: string;
  display: string;
  shadeId?: string;
  hex?: string;
  finishes?: string[];
  /** The scan that made the save: while it is here, "Undo" can take the save back. */
  captureId?: string;
  undoing?: boolean;
  /** Why the undo did not work. */
  failure?: string;
}

/** What an undo came to; `restored`: the polish as it is now, null when it is no longer the user's. */
export function undoneText(restored: { status: string; quantity: number } | null): string {
  if (!restored) return "Undone, not saved";
  if (restored.status === "wishlist") return "Undone, back on your wishlist";
  return restored.status === "owned" ? `Undone, you still have ${restored.quantity}` : "Undone, as it was before";
}

/** The line once a save has been taken back. */
export function undoneNotice(saved: SavedNotice, restored: { status: string; quantity: number } | null): SavedNotice {
  return {
    text: undoneText(restored),
    display: saved.display,
    ...(saved.hex ? { hex: saved.hex } : {}),
    ...(saved.finishes ? { finishes: saved.finishes } : {}),
  };
}

/**
 * What a save did, for the line that stays up while the next bottle is scanned. `null` when the
 * card still has something to say or ask (an extra bottle that can be taken back).
 */
export function savedNotice(verdict: CaptureVerdict): SavedNotice | null {
  const saved =
    verdict.kind === "added"
      ? (verdict.quantity ?? 1) > 1
        ? `Another bottle added, you now have ${verdict.quantity}`
        : "Added to your collection"
      : verdict.kind === "checked" && verdict.relationship === "wishlisted" && verdict.wishlistedNow
        ? "Saved to your wishlist"
        : null;
  if (!saved || (verdict.kind !== "added" && verdict.kind !== "checked")) return null;
  return {
    text: saved,
    display: verdict.display,
    ...(verdict.shadeId ? { shadeId: verdict.shadeId } : {}),
    ...(verdict.hex ? { hex: verdict.hex } : {}),
    ...(verdict.finishes ? { finishes: verdict.finishes } : {}),
  };
}
