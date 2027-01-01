"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { describeTwoColors, resolveDisplayHex, twoColors, type HexLabelQueueItem, type ThermalLabelItem } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { checkThermalLabel, getHexLabelShade } from "@/lib/api";
import { draftOf, type ThermalUndo } from "@/lib/thermal-label";
import { AsUsersSeeIt, MarkedPicture, StateColor } from "./thermal-colors";
import { ThermalEditor } from "./thermal-editor";

/** Pages through labeled thermals: the picture with both points, the two colors, "Looks right" or "Fix". */
export function ThermalReview({
  thermals,
  onDone,
  onSaved,
}: {
  thermals: readonly ThermalLabelItem[];
  onDone: () => void;
  onSaved: (name: string, undo: ThermalUndo | null) => void;
}) {
  // What was unchecked when the review began: the list behind it may shrink meanwhile.
  const [queue] = useState(thermals);
  const [index, setIndex] = useState(0);
  const [checked, setChecked] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; item?: HexLabelQueueItem } | null>(null);
  const [fixing, setFixing] = useState(false);
  const [busy, setBusy] = useState(false);

  const current = queue[index];
  const key = `${current?.shadeId}#${attempt}`;
  useEffect(() => {
    if (!current) return;
    let stale = false;
    getHexLabelShade(current.shadeId).then(
      (item) => !stale && setLoaded({ key, item }),
      () => !stale && setLoaded({ key })
    );
    return () => {
      stale = true;
    };
  }, [current, key]);

  if (!current) {
    return (
      <div className="space-y-3 py-8 text-center">
        <p className="heading-card">That was the last one</p>
        <p className="text-sm text-muted-foreground">
          {checked} of {queue.length} called right just now.
        </p>
        <Button type="button" onClick={onDone}>
          Back to the list
        </Button>
      </div>
    );
  }

  const item = loaded?.key === key ? loaded.item : null;
  const next = () => {
    setFixing(false);
    setIndex((value) => value + 1);
  };

  const shown = item && {
    displayHex: resolveDisplayHex({
      vendorHex: item.vendorHex ?? undefined,
      detectedHex: item.detectedHex ?? undefined,
      nameHex: item.nameHex ?? undefined,
    }) ?? "",
    finishes: item.finishes,
    extraColors: item.extraColor && [item.extraColor],
  };
  const colors = shown && twoColors({ vendorHex: shown.displayHex, extraColors: shown.extraColors });
  const draft = item ? draftOf(item).draft : null;
  const pictures = item && draft
    ? item.images.filter((image) => image.imageId === draft.cold?.imageId || image.imageId === draft.warm?.imageId)
    : [];

  async function looksRight() {
    if (!colors) return;
    setBusy(true);
    try {
      await checkThermalLabel(current.shadeId, { displayHex: colors.first.hex, extraHex: colors.extra.hex, role: colors.extra.state });
      setChecked((value) => value + 1);
      next();
    } catch (error) {
      toast.error("Not marked as checked", { description: error instanceof Error ? error.message : "Try again." });
      setAttempt((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="thermal-review">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {index + 1} of {queue.length}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Stop checking
        </Button>
      </div>
      {loaded?.key !== key ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : !item ? (
        <div className="space-y-2 py-8 text-center text-sm">
          <p>
            {current.brand} {current.name} could not be loaded.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </div>
      ) : fixing ? (
        <ThermalEditor
          key={item.shadeId}
          item={item}
          onCancel={() => setFixing(false)}
          onSaved={(undo) => {
            onSaved(`${item.brand} ${item.name}`, undo);
            // Look at the corrected pair before calling it right.
            setFixing(false);
            setAttempt((value) => value + 1);
          }}
        />
      ) : (
        <section aria-label={`${item.brand} ${item.name}`} className="space-y-4">
          <header>
            <p className="text-sm text-muted-foreground">{item.brand}</p>
            <h3 className="heading-card">{item.name}</h3>
          </header>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="grid content-start gap-3 sm:auto-cols-fr sm:grid-flow-col">
              {pictures.map((image) => (
                <MarkedPicture key={image.imageId} image={image} draft={draft!} alt={`${item.brand} ${item.name}`} />
              ))}
              {pictures.length === 0 ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  These colors were typed, or came with a merged polish: no point on a picture.
                </p>
              ) : null}
            </div>
            <div className="space-y-4">
              {colors && shown ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {[colors.first, colors.extra]
                      .sort((a, b) => a.state.localeCompare(b.state))
                      .map(({ state, hex }) => (
                        <StateColor key={state} state={state} hex={hex} />
                      ))}
                  </div>
                  <AsUsersSeeIt polish={shown} />
                  <p className="text-sm">{describeTwoColors(colors)}</p>
                </>
              ) : (
                <p className="text-sm">
                  Users see one color: the two are almost the same, or the second one was removed meanwhile.
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" disabled={busy || !colors} onClick={() => void looksRight()}>
                  Looks right
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setFixing(true)}>
                  Fix
                </Button>
                <Button type="button" variant="ghost" className="col-span-2" disabled={busy} onClick={next}>
                  Later
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
