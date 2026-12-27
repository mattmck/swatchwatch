/**
 * Pure helpers for Rapid Add's guided bottle sequence: which surface the camera asks for,
 * how a pick row and the verdicts after an Add or a create read. No DOM or network.
 */
import {
  BOTTLE_SURFACE_FRAME_TYPE,
  DEFAULT_SURFACE_PROMPTS,
  type BottleCameraView,
  type BottleSurface,
  type CaptureBrandConflict,
  type CaptureCheckCandidate,
  type CaptureBrandHintEcho,
  type CaptureCheckResponse,
  type CreateCardEdits,
  type CreateCardModel,
  type Polish,
  type PolishCreateResponse,
  type StickyHints,
} from "swatchwatch-shared";
import {
  verdictFromCheck,
  type AddedVerdict,
  type CaptureEvidenceSummary,
  type CaptureVerdict,
  type CheckedVerdict,
  type NearDupeVerdict,
  type OwnedVerdict,
} from "./capture-verdict";
import { shelfQuantity } from "./rapid-add-shelf";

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
  /** "87% match". */
  confidenceLabel: string;
  /** "Δ color 0.04" when the glass photo gave a hex to compare. */
  colorDeltaLabel: string | null;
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

export function pickRowView(candidate: CaptureCheckCandidate, conflict: CaptureBrandConflict | null): PickRowView {
  const { relationship, quantity } = candidate.ownership;
  return {
    shadeId: candidate.shadeId ?? "",
    display: candidate.display,
    ...(candidate.hex ? { hex: candidate.hex } : {}),
    confidenceLabel: `${Math.round(candidate.confidence * 100)}% match`,
    colorDeltaLabel: typeof candidate.colorDistance === "number" ? `Δ color ${candidate.colorDistance.toFixed(2)}` : null,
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
 * Quantity a bottle-flow Add writes: one more bottle on an owned shade, else one. `current`: the
 * polish read again, when it may have changed since the card came up (#855); an add then never
 * lowers its count.
 */
export function bottleAddQuantity(
  verdict: CheckedVerdict | NearDupeVerdict,
  current?: Pick<Polish, "status" | "quantity"> | null,
): number {
  if (current) {
    return shelfQuantity(
      current,
      verdict.kind === "checked" && verdict.relationship === "owned" ? "bought_another" : "add",
    );
  }
  return verdict.kind === "checked" && verdict.relationship === "owned" ? (verdict.quantity ?? 0) + 1 : 1;
}

/**
 * The verdict after Add on a `checked` / near-dupe card (`updatePolish`, no finalize): an owned
 * shade becomes the "counted another bottle" verdict (with its undo), anything else is "added".
 */
export function verdictAfterBottleAdd(
  verdict: CheckedVerdict | NearDupeVerdict,
  inventoryItemId: string | undefined,
): OwnedVerdict | AddedVerdict {
  if (verdict.kind === "checked" && verdict.relationship === "owned" && inventoryItemId) {
    const previousQuantity = verdict.quantity ?? 0;
    return {
      kind: "owned",
      display: verdict.display,
      inventoryItemId,
      ...(verdict.shadeId ? { shadeId: verdict.shadeId } : {}),
      previousQuantity,
      quantity: previousQuantity + 1,
      ...(verdict.hex ? { hex: verdict.hex } : {}),
    };
  }
  const added: AddedVerdict = {
    kind: "added",
    display: verdict.display,
    priorOwnership: verdict.kind === "near_dupe" || verdict.relationship === "notOwned" ? "none" : "unknown",
  };
  if (inventoryItemId) added.inventoryItemId = inventoryItemId;
  if (verdict.shadeId) added.shadeId = verdict.shadeId;
  return added;
}

/**
 * The verdict after the create card's save, from what the server did: "added", a wishlisted `checked`
 * card, or one more bottle of a polish the user had (#1017). A repeat of a save whose answer was lost
 * also finds "their" polish; that one has the single bottle it was saved with. `asked`: what the user
 * tapped. A Wishlist that found the polish owned left it alone, so there is no bottle to take back.
 */
export function verdictAfterCreate(
  created: Pick<Polish, "id" | "inventoryItemId" | "quantity"> & Partial<Pick<PolishCreateResponse, "saved">>,
  card: CreateCardModel,
  edits: CreateCardEdits,
  status: "owned" | "wishlist",
  asked: "owned" | "wishlist" = status,
): CheckedVerdict | AddedVerdict | OwnedVerdict {
  const display = `${edits.brand.trim()} — ${edits.shadeName.trim()}`;
  const shadeId = String(created.id);
  if (status === "wishlist") {
    return {
      kind: "checked",
      relationship: "wishlisted",
      display,
      shadeId,
      ...(edits.hex ? { hex: edits.hex } : {}),
      gtin: card.gtin ?? "",
      wishlistedNow: true,
    };
  }
  const quantity = created.quantity ?? 1;
  if (asked === "owned" && created.saved?.alreadyHeld && quantity > 1 && created.inventoryItemId) {
    return {
      kind: "owned",
      display,
      shadeId,
      inventoryItemId: String(created.inventoryItemId),
      previousQuantity: quantity - 1,
      quantity,
      addedAsNew: true,
      ...(edits.hex ? { hex: edits.hex } : {}),
    };
  }
  return {
    kind: "added",
    display,
    shadeId,
    ...(created.inventoryItemId ? { inventoryItemId: String(created.inventoryItemId) } : {}),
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
}

/**
 * What a save did, for the line that stays up while the next bottle is scanned. `null` when the
 * card still has something to say or ask (an extra bottle that can be taken back).
 */
export function savedNotice(verdict: CaptureVerdict): SavedNotice | null {
  const saved =
    verdict.kind === "added"
      ? "Added to your collection"
      : verdict.kind === "checked" && verdict.relationship === "wishlisted" && verdict.wishlistedNow
        ? "Saved to your wishlist"
        : null;
  if (!saved || (verdict.kind !== "added" && verdict.kind !== "checked")) return null;
  return { text: saved, display: verdict.display, ...(verdict.shadeId ? { shadeId: verdict.shadeId } : {}) };
}
