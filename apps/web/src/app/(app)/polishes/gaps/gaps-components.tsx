import { Fragment } from "react";
import Link from "next/link";
import type { CollectionGapCell, HueFamily, LightnessBand, Polish } from "swatchwatch-shared";
import { gapCellToSeedHex, HUE_FAMILY_ORDER, LIGHTNESS_BAND_ORDER } from "@/lib/color-utils";
import { PolishSwatch, PolishTip, SwatchWords } from "@/components/polish-tip";
import { cn } from "@/lib/utils";
import { detailHref } from "@/lib/detail-href";
import {
  cellKey,
  cellName,
  type CellSeverity,
  getSeverity,
  getVisibleItems,
  HUE_META,
  LIGHTNESS_META,
  SEVERITY_META,
  shouldShowTruncationSummary,
} from "./gaps-utils";

export type CellBoundPolish = {
  polish: Polish;
  colorHex: string;
  hueFamily: HueFamily;
  lightnessBand: LightnessBand;
  owned: boolean;
};

/**
 * Compact list of polishes assigned to a selected heatmap cell.
 * @param title Section title.
 * @param items Matched polishes.
 * @param emptyLabel Message shown when `items` is empty.
 * @param resolveVisibleItems Optional override for computing visible rows (used by tests).
 * @param returnTo `returnTo` for the detail links (#348); defaults to the current page.
 * @returns A list with its count, up to six links, and optional truncation summary.
 */
export function CellMatchesList({
  title,
  items,
  emptyLabel,
  resolveVisibleItems = getVisibleItems,
  returnTo,
}: {
  title: string;
  items: CellBoundPolish[];
  emptyLabel: string;
  resolveVisibleItems?: (items: CellBoundPolish[], maxVisible?: number) => CellBoundPolish[];
  returnTo?: string;
}) {
  const visible = resolveVisibleItems(items, 6);

  return (
    <section aria-label={title} className="space-y-1">
      <h3 className="text-sm font-semibold">
        {title} <span className="font-normal text-muted-foreground">{items.length}</span>
      </h3>
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <>
          {visible.map((item) => (
            <Link
              key={item.polish.id}
              href={detailHref(item.polish.id, returnTo)}
              className="-mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PolishSwatch polish={item.polish} decorative />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{item.polish.name}</span>
                <span className="block truncate text-sm text-muted-foreground">{item.polish.brand}</span>
                <SwatchWords polish={item.polish} />
              </span>
            </Link>
          ))}
          {shouldShowTruncationSummary(items.length, visible.length) && (
            <p className="text-xs text-muted-foreground">
              Showing {visible.length} of {items.length}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** The tip of a cell: its color painted large when covered, small when thin, only an outline when missing. */
export function CellTip({ cell, severity }: { cell: Pick<CollectionGapCell, "hueFamily" | "lightnessBand">; severity: CellSeverity }) {
  return (
    <PolishTip
      hex={severity === "missing" ? null : gapCellToSeedHex(cell.hueFamily, cell.lightnessBand)}
      size={severity === "thin" ? "xs" : "sm"}
    />
  );
}

/**
 * The owned shades by hue and lightness, one button per cell. On a phone the hues run down the page, so
 * all of it fits; on wide screens they run across.
 */
export function GapGrid({
  cellsByKey,
  missingKeys,
  thinKeys,
  selectedCellKey,
  onSelect,
}: {
  cellsByKey: Map<string, CollectionGapCell>;
  missingKeys: Set<string>;
  thinKeys: Set<string>;
  selectedCellKey: string | null;
  onSelect: (key: string) => void;
}) {
  const labelClass = "flex items-center text-xs leading-tight text-muted-foreground";
  return (
    <div className="grid grid-cols-[4rem_repeat(5,minmax(0,1fr))] gap-1 lg:grid-flow-col lg:grid-cols-[5rem_repeat(8,minmax(0,1fr))] lg:grid-rows-[auto_repeat(5,auto)] lg:gap-2">
      <span aria-hidden="true" />
      {LIGHTNESS_BAND_ORDER.map((band) => (
        <span key={band} className={cn(labelClass, "justify-center text-center lg:justify-start lg:text-left")}>
          {LIGHTNESS_META[band].label}
        </span>
      ))}
      {HUE_FAMILY_ORDER.map((hueFamily) => (
        <Fragment key={hueFamily}>
          <span className={cn(labelClass, "lg:justify-center lg:text-center")}>
            {/* Break after the slash ("Oranges/Corals") rather than in the middle of a word. */}
            {HUE_META[hueFamily].label.replace("/", "/\u200B")}
          </span>
          {LIGHTNESS_BAND_ORDER.map((lightnessBand) => {
            const key = cellKey({ hueFamily, lightnessBand });
            const cell = cellsByKey.get(key);
            if (!cell) return <span key={key} />;
            const severity = getSeverity(cell, missingKeys, thinKeys);
            const selected = key === selectedCellKey;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected}
                aria-label={`${cellName(cell)}: ${cell.count} ${cell.count === 1 ? "color" : "colors"}, ${SEVERITY_META[severity].label.toLowerCase()}`}
                onClick={() => onSelect(key)}
                className={cn(
                  "flex min-h-16 flex-col items-center justify-end gap-1 rounded-lg border bg-card p-1.5 text-sm outline-none hover:border-foreground/50 focus-visible:ring-2 focus-visible:ring-ring",
                  selected && "border-primary bg-accent text-accent-foreground hover:border-primary"
                )}
              >
                <CellTip cell={cell} severity={severity} />
                <span className="font-semibold leading-none">{cell.count}</span>
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
