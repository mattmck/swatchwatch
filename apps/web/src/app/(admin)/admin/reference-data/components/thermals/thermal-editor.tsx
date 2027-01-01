"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ImageOff, Pipette } from "lucide-react";
import { toast } from "sonner";
import {
  HEX_LABEL_SAMPLE_SIZES,
  describeHexColor,
  describeTwoColors,
  otherThermalState,
  twoColors,
  type HexLabelQueueItem,
  type ThermalState,
} from "swatchwatch-shared";
import { getEyeDropperCtor, ImageSampler } from "@/components/hex-sampler";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { removeThermalColor, saveThermalColors, undoThermalColors } from "@/lib/api";
import { normalizeHexInput } from "@/lib/hex-sampling";
import {
  draftOf,
  draftProblem,
  draftRequest,
  saveThermal,
  suggestedMain,
  swapStates,
  type ThermalDraft,
  type ThermalPick,
  type ThermalUndo,
} from "@/lib/thermal-label";
import { cn } from "@/lib/utils";
import { AsUsersSeeIt, STATE_LABELS, StateColor, capitalize, pinsOn } from "./thermal-colors";

export const THERMAL_API = { saveThermalColors, removeThermalColor, undoThermalColors };

const STATES = ["cold", "warm"] as const;

/**
 * Picks the two colors of one thermal: tap the polish where it is cold, then where it is warm, on the same
 * picture or on two. Both points stay marked with the two colors named over the picture; the larger swatches and
 * the one users will see are beside it (under it on a phone). Saving shows them to users at once. Key it by shade.
 */
export function ThermalEditor({
  item,
  onSaved,
  onCancel,
  onNoPicture,
}: {
  item: HexLabelQueueItem;
  onSaved: (undo: ThermalUndo | null) => void;
  onCancel: () => void;
  /** "No picture shows both colors"; left out while changing a label. */
  onNoPicture?: () => Promise<void>;
}) {
  const [start] = useState(() => draftOf(item));
  const [draft, setDraft] = useState<ThermalDraft>(start.draft);
  const [chosenMain, setChosenMain] = useState<ThermalState | null>(start.main);
  const [active, setActive] = useState<ThermalState>("cold");
  const [typed, setTyped] = useState<Partial<Record<ThermalState, string>>>({});
  const [imageIndex, setImageIndex] = useState(() =>
    Math.max(0, item.images.findIndex((image) => image.imageId === (start.draft.cold?.imageId ?? item.label?.imageId)))
  );
  const [sampleSize, setSampleSize] = useState<number>(
    start.draft.cold?.samplePoint?.size ?? start.draft.warm?.samplePoint?.size ?? 15
  );
  const root = useRef<HTMLElement>(null);
  // Opened from far down a list on a phone, it would start in the middle of the picture.
  // In braces: it returns a promise in newer browsers, which React would take for a cleanup.
  useEffect(() => {
    root.current?.scrollIntoView({ block: "start" });
  }, []);
  const [busy, setBusy] = useState(false);
  const [canUseEyeDropper] = useState(() => getEyeDropperCtor() !== null);

  const image = item.images[imageIndex] ?? null;
  const main = chosenMain ?? suggestedMain(draft, item);
  const role = otherThermalState(main);
  const problem = draftProblem(draft, item.images.length > 0);
  const pair = { displayHex: draft[main]?.hex ?? "", finishes: item.finishes, extraColors: draft[role] && [{ hex: draft[role].hex, role }] };
  const colors = twoColors({ vendorHex: pair.displayHex, extraColors: pair.extraColors });

  function pick(state: ThermalState, value: ThermalPick) {
    setDraft((current) => ({ ...current, [state]: value }));
    setTyped((current) => ({ ...current, [state]: undefined }));
    // The next tap is for the other color while that one is missing.
    const other = otherThermalState(state);
    if (!draft[other]) setActive(other);
  }

  async function pickFromScreen() {
    const EyeDropper = getEyeDropperCtor();
    if (!EyeDropper) return;
    try {
      const hex = normalizeHexInput((await new EyeDropper().open()).sRGBHex);
      if (hex) pick(active, { hex, imageId: image?.imageId ?? null, method: "eyedropper", samplePoint: null });
    } catch {
      // Closed with Escape.
    }
  }

  async function save() {
    const request = draftRequest(item, draft, main);
    if (problem || !request) return;
    setBusy(true);
    try {
      onSaved(await saveThermal(THERMAL_API, request));
    } catch (error) {
      toast.error("The colors were not saved", {
        description: error instanceof Error && error.message ? error.message : "Try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function noPicture() {
    setBusy(true);
    try {
      await onNoPicture?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={root} aria-label={`${item.brand} ${item.name}`} className="scroll-mt-(--editor-top,5rem) space-y-4" data-testid="thermal-editor">
      <header>
        <p className="text-sm text-muted-foreground">{item.brand}</p>
        <h3 className="heading-card">{item.name}</h3>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          <div role="group" aria-label="Color to pick" className="grid grid-cols-2 gap-2">
            {STATES.map((state) => (
              <Button
                key={state}
                type="button"
                variant={active === state ? "default" : "outline"}
                aria-pressed={active === state}
                aria-label={`Pick ${state}`}
                className="h-auto justify-start gap-3 p-2 text-left whitespace-normal"
                onClick={() => setActive(state)}
              >
                <span
                  aria-hidden
                  className={cn("size-12 shrink-0 rounded-md border border-white/70", !draft[state] && "border-dashed border-current")}
                  style={draft[state] ? { backgroundColor: draft[state].hex } : undefined}
                />
                <span className="min-w-0">
                  <span className="block">{STATE_LABELS[state]}</span>
                  <span className="block text-xs font-normal">
                    {draft[state] ? capitalize(describeHexColor(draft[state].hex)) : image ? "Tap the picture" : "Type its code"}
                  </span>
                </span>
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground" role="status">
            {problem ?? (image ? "Both colors are picked. Tap the picture to correct the chosen one." : "Both colors are picked.")}
          </p>
          {image ? (
            <ImageSampler
              key={image.url}
              src={image.url}
              alt={`${item.brand} ${item.name}, picture ${imageIndex + 1}. Tap where the polish is ${active}`}
              sampleSize={sampleSize}
              pins={pinsOn(draft, image.imageId)}
              onPick={({ sample, samplePoint }) =>
                pick(active, { hex: sample.hex, imageId: image.imageId, method: "canvas", samplePoint })
              }
            />
          ) : (
            <p className="flex min-h-40 items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground">
              <ImageOff className="size-5" /> No pictures of this polish
            </p>
          )}
          {item.images.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Pictures">
              {item.images.map((other, index) => (
                <button
                  key={other.imageId}
                  type="button"
                  aria-pressed={index === imageIndex}
                  aria-label={`Picture ${index + 1}`}
                  onClick={() => setImageIndex(index)}
                  className={cn(
                    "relative size-16 overflow-hidden rounded-md border-2 bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    index === imageIndex ? "border-primary" : "border-transparent"
                  )}
                >
                  <SwatchThumbnail src={other.url} displaySize={64} alt="" className="size-full object-cover" />
                  <span aria-hidden className="absolute right-0.5 bottom-0.5 flex gap-0.5">
                    {STATES.filter((state) => draft[state]?.imageId === other.imageId).map((state) => (
                      <span key={state} className="size-3 rounded-full border border-white" style={{ backgroundColor: draft[state]?.hex }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className={cn("flex items-center gap-2", !image && "hidden")}>
              Area to average
              <select
                value={sampleSize}
                onChange={(event) => setSampleSize(Number(event.target.value))}
                className="h-9 rounded-md border border-input bg-card px-2 pointer-coarse:min-h-11"
              >
                {HEX_LABEL_SAMPLE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size === 1 ? "1 pixel" : `${size} × ${size} pixels`}
                  </option>
                ))}
              </select>
            </label>
            {canUseEyeDropper ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void pickFromScreen()}>
                <Pipette /> Pick from the screen
              </Button>
            ) : null}
          </div>
        </div>

        <aside aria-label="The two colors" className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {STATES.map((state) => (
              <div key={state} className="min-w-0 space-y-2">
                <StateColor state={state} hex={draft[state]?.hex ?? null} />
                <Input
                  aria-label={`${STATE_LABELS[state]} color as a hex code`}
                  className="font-mono"
                  placeholder="#A1B2C3"
                  spellCheck={false}
                  autoComplete="off"
                  value={typed[state] ?? draft[state]?.hex ?? ""}
                  onChange={(event) => {
                    const hex = normalizeHexInput(event.target.value);
                    setTyped((current) => ({ ...current, [state]: event.target.value }));
                    if (hex && hex !== draft[state]?.hex) {
                      setDraft((current) => ({ ...current, [state]: { hex, imageId: null, method: "manual", samplePoint: null } }));
                    }
                  }}
                  onBlur={() => setTyped((current) => ({ ...current, [state]: undefined }))}
                />
              </div>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!draft.cold && !draft.warm}
            onClick={() => {
              // The main color stays the main color; only what it is called changes.
              if (chosenMain) setChosenMain(otherThermalState(chosenMain));
              setDraft(swapStates(draft));
              setTyped({});
            }}
          >
            <ArrowLeftRight /> Swap cold and warm
          </Button>

          {problem ? null : (
            <div className="space-y-3 border-t pt-4">
              <p className="text-sm font-medium">As users will see it</p>
              <AsUsersSeeIt polish={pair} />
              <p className="text-sm">{colors ? describeTwoColors(colors) : null}</p>
              <fieldset className="space-y-1 text-sm">
                <legend className="font-medium">Main color</legend>
                <p className="text-muted-foreground">
                  The Gap Map and the color families go by this one. We chose the one nearer to the polish&apos;s color today.
                </p>
                <div className="flex gap-4">
                  {STATES.map((state) => (
                    <label key={state} className="flex items-center gap-2 pointer-coarse:min-h-11">
                      <input type="radio" name="thermal-main" checked={main === state} onChange={() => setChosenMain(state)} />
                      {STATE_LABELS[state]}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button type="button" disabled={busy || problem !== null} onClick={() => void save()}>
              {busy ? "Saving…" : "Save both colors"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            {onNoPicture ? (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void noPicture()}>
                No picture shows both colors
              </Button>
            ) : null}
          </div>
        </aside>
      </div>
    </section>
  );
}
