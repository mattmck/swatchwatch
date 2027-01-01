import {
  areTwoColors,
  colorDistance,
  normalizeHexColor,
  otherThermalState,
  resolveDisplayHex,
  type ExtraColor,
  type HexLabelImage,
  type HexLabelQueueItem,
  type HexLabelRequest,
  type HexLabelSampleMethod,
  type HexLabelSamplePoint,
  type ThermalColorsResponse,
  type ThermalState,
} from "swatchwatch-shared";

/**
 * Labeling the two colors of a thermal (#1070, /admin?tab=hex-labeling, "Thermals"). The admin thinks in cold and warm;
 * the shade stores a main color (its display color, which the Gap Map and the color families go by) and
 * the other one. This module is the way between the two, and the calls that change it.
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
  "shadeId" | "label" | "extraColor" | "vendorHex" | "detectedHex" | "nameHex"
> & { images: readonly Pick<HexLabelImage, "imageId">[] };

const displayHexOf = (item: LabeledItem) =>
  normalizeHexColor(
    resolveDisplayHex({
      vendorHex: item.vendorHex ?? undefined,
      detectedHex: item.detectedHex ?? undefined,
      nameHex: item.nameHex ?? undefined,
    })
  );

const typed = (hex: string): ThermalPick => ({ hex, imageId: null, method: "manual", samplePoint: null });

/**
 * The colors to start from: those users see, with the points they were picked at; else a label not shown yet.
 * A point on a picture the polish no longer has is left out and the color stays, so that it can still be
 * looked at, swapped and saved.
 */
export function draftOf(item: LabeledItem): { draft: ThermalDraft; main: ThermalState | null } {
  const { label, extraColor } = item;
  const onPicture = (pick: ThermalPick): ThermalPick =>
    pick.imageId === null || item.images.some(({ imageId }) => imageId === pick.imageId)
      ? pick
      : { ...pick, imageId: null, samplePoint: null };
  const display = displayHexOf(item);
  const labeled = label?.hex && label.extraColor ? { label, hex: label.hex, extra: label.extraColor } : null;
  const isShown = (hex: string, extra: ExtraColor) =>
    !extraColor || (hex === display && extra.hex === extraColor.hex && extra.role === extraColor.role);

  if (labeled && isShown(labeled.hex, labeled.extra)) {
    const { role, ...extra } = labeled.extra;
    const { imageId, method, samplePoint } = labeled.label;
    const main = otherThermalState(role);
    return {
      draft: { ...EMPTY_THERMAL_DRAFT, [main]: onPicture({ hex: labeled.hex, imageId, method, samplePoint }), [role]: onPicture(extra) },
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

/** Why the draft cannot be saved yet, in words; null when it can. `hasPictures`: there is something to tap. */
export function draftProblem({ cold, warm }: ThermalDraft, hasPictures = true): string | null {
  if (!cold && !warm) {
    return hasPictures
      ? "Pick the cold color and the warm color on the picture."
      : "Type the code of the cold color and of the warm color, or pick them from the screen.";
  }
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
  saveThermalColors(shadeId: string, request: HexLabelRequest): Promise<ThermalColorsResponse>;
  removeThermalColor(shadeId: string): Promise<ThermalColorsResponse>;
  undoThermalColors(shadeId: string, undoId: string): Promise<ThermalColorsResponse>;
}

/** Brings the polish back to exactly how it was before the change (the API kept it); refused when it changed again since. */
export type ThermalUndo = () => Promise<unknown>;

const undoOf = (api: ThermalLabelApi, { shadeId, undoId }: ThermalColorsResponse): ThermalUndo | null =>
  undoId === null ? null : () => api.undoThermalColors(shadeId, undoId);

/** Saves both colors and shows them to users. Resolves to its Undo. */
export async function saveThermal(api: ThermalLabelApi, request: HexLabelRequest): Promise<ThermalUndo | null> {
  return undoOf(api, await api.saveThermalColors(request.shadeId, request));
}

/** Takes the second color away; the first one stays as it is. Resolves to its Undo, null when there was none to take. */
export async function removeThermal(api: ThermalLabelApi, shadeId: string): Promise<ThermalUndo | null> {
  return undoOf(api, await api.removeThermalColor(shadeId));
}
