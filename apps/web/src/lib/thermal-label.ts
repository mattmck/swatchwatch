import {
  areTwoColors,
  colorDistance,
  normalizeHexColor,
  otherThermalState,
  resolveDisplayHex,
  type ExtraColor,
  type HexLabelPromoteResponse,
  type HexLabelQueueItem,
  type HexLabelRequest,
  type HexLabelSampleMethod,
  type HexLabelSamplePoint,
  type HexLabelSaveResponse,
  type ThermalState,
} from "swatchwatch-shared";
import { labelToRequest } from "./hex-sampling";

/**
 * Labeling the two colors of a thermal (#1070, /admin?tab=hex-labeling, "Thermals"). The admin thinks in cold and warm;
 * the shade stores a main color (its display color, which the Gap Map and the color families go by) and
 * the other one. This module is the way between the two, and the one Undo for whatever was changed.
 */

/** A color as it was picked: on a picture, with the browser's eyedropper, or typed. */
export interface ThermalPick {
  hex: string;
  imageId: string | null;
  method: HexLabelSampleMethod | null;
  samplePoint: HexLabelSamplePoint | null;
}

export type ThermalDraft = Record<ThermalState, ThermalPick | null>;

export const EMPTY_THERMAL_DRAFT: ThermalDraft = { cold: null, warm: null };

export type LabeledItem = Pick<
  HexLabelQueueItem,
  "shadeId" | "label" | "extraColor" | "vendorHex" | "vendorHexSource" | "detectedHex" | "nameHex"
>;

const displayHexOf = (item: LabeledItem) =>
  normalizeHexColor(
    resolveDisplayHex({
      vendorHex: item.vendorHex ?? undefined,
      detectedHex: item.detectedHex ?? undefined,
      nameHex: item.nameHex ?? undefined,
    })
  );

const typed = (hex: string): ThermalPick => ({ hex, imageId: null, method: "manual", samplePoint: null });

/** The colors to start from: those users see, with the points they were picked at; else a label not shown yet. */
export function draftOf(item: LabeledItem): { draft: ThermalDraft; main: ThermalState | null } {
  const { label, extraColor } = item;
  const display = displayHexOf(item);
  const labeled = label?.hex && label.extraColor ? { label, hex: label.hex, extra: label.extraColor } : null;
  const isShown = (hex: string, extra: ExtraColor) =>
    !extraColor || (hex === display && extra.hex === extraColor.hex && extra.role === extraColor.role);

  if (labeled && isShown(labeled.hex, labeled.extra)) {
    const { role, ...extra } = labeled.extra;
    const { imageId, method, samplePoint } = labeled.label;
    const main = otherThermalState(role);
    return {
      draft: { ...EMPTY_THERMAL_DRAFT, [main]: { hex: labeled.hex, imageId, method, samplePoint }, [role]: extra },
      main,
    };
  }
  if (extraColor && display) {
    const main = otherThermalState(extraColor.role);
    return { draft: { ...EMPTY_THERMAL_DRAFT, [main]: typed(display), [extraColor.role]: typed(extraColor.hex) }, main };
  }
  return { draft: EMPTY_THERMAL_DRAFT, main: null };
}

/** The state whose color is nearer to the polish's color as it is now: it stays the main one. Cold on a tie. */
export function suggestedMain(draft: ThermalDraft, item: LabeledItem): ThermalState {
  const display = displayHexOf(item);
  if (!display || !draft.cold || !draft.warm) return "cold";
  return colorDistance(draft.warm.hex, display) < colorDistance(draft.cold.hex, display) ? "warm" : "cold";
}

export const swapStates = (draft: ThermalDraft): ThermalDraft => ({ cold: draft.warm, warm: draft.cold });

/** Why the draft cannot be saved yet, in words; null when it can. */
export function draftProblem({ cold, warm }: ThermalDraft): string | null {
  if (!cold && !warm) return "Pick the cold color and the warm color on the picture.";
  if (!cold) return "Now pick the cold color.";
  if (!warm) return "Now pick the warm color.";
  if (!areTwoColors(cold.hex, warm.hex)) {
    return "The two colors are almost the same. Pick the polish in its other state, cold or warm.";
  }
  return null;
}

/** The label to save: the main color first, the other one beside it. */
export function draftRequest(item: LabeledItem, draft: ThermalDraft, main: ThermalState): HexLabelRequest | null {
  const role = otherThermalState(main);
  const first = draft[main];
  const extra = draft[role];
  if (!first || !extra) return null;
  return { shadeId: item.shadeId, ...first, note: item.label?.note ?? null, extraColor: { ...extra, role } };
}

export interface ThermalLabelApi {
  saveHexLabel(request: HexLabelRequest): Promise<HexLabelSaveResponse>;
  deleteHexLabel(trainingSampleId: string): Promise<unknown>;
  promoteHexLabel(trainingSampleId: string): Promise<HexLabelPromoteResponse>;
  undoVendorHexPromotion(shadeId: string): Promise<HexLabelPromoteResponse>;
}

/** Brings the shade back to how it was before the last change, in one call. */
export type ThermalUndo = () => Promise<void>;

/** Saves both colors and shows them to users, as Save and then Promote do. Resolves to its Undo. */
export async function saveThermal(api: ThermalLabelApi, before: LabeledItem, request: HexLabelRequest): Promise<ThermalUndo> {
  const saved = await api.saveHexLabel(request);
  await api.promoteHexLabel(saved.label.trainingSampleId);
  return async () => {
    if (before.extraColor) return showAgain(api, before);
    const { previous } = saved;
    if (before.vendorHexSource === "manual_label" && before.vendorHex) {
      // A first color was promoted before: that one stays, only the second color goes.
      const kept: HexLabelRequest =
        previous?.hex === before.vendorHex ? labelToRequest(previous) : { shadeId: before.shadeId, method: "manual" };
      const { label } = await api.saveHexLabel({ ...kept, hex: before.vendorHex, extraColor: null });
      await api.promoteHexLabel(label.trainingSampleId);
    } else {
      await api.undoVendorHexPromotion(before.shadeId);
    }
    if (previous) await api.saveHexLabel(labelToRequest(previous));
    else await api.deleteHexLabel(saved.label.trainingSampleId);
  };
}

/** Takes both colors away again, as Undo of the Promote does. Resolves to its Undo. */
export async function removeThermal(api: ThermalLabelApi, before: LabeledItem): Promise<ThermalUndo> {
  await api.undoVendorHexPromotion(before.shadeId);
  return () => showAgain(api, before);
}

async function showAgain(api: ThermalLabelApi, before: LabeledItem): Promise<void> {
  const { draft, main } = draftOf(before);
  const request = main && draftRequest(before, draft, main);
  if (!request) throw new Error("There were no two colors to bring back");
  const { label } = await api.saveHexLabel(request);
  await api.promoteHexLabel(label.trainingSampleId);
}
