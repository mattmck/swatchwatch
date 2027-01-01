import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  GAP_HUE_META,
  gapCellKey,
  describeTwoColors,
  gapCellToSeedHex,
  HUE_FAMILY_ORDER,
  LIGHTNESS_BAND_ORDER,
  resolvePolishFinishes,
  type CollectionGapCell,
  type GapCellSupply,
  type HueFamily,
  type Polish,
} from "swatchwatch-shared";
import { Undo2 } from "lucide-react";
import { ColorDot } from "@/components/color-dot";
import { ThermalMark } from "@/components/thermal-mark";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import { StatusChip } from "@/components/status-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { detailHref } from "@/lib/detail-href";
import { cn } from "@/lib/utils";
import {
  BAND_LABELS,
  familyName,
  SQUARE_STATE_META,
  squareCount,
  squareLabel,
  squareName,
  squareStyle,
  type GapMap,
  type SquareState,
} from "./gaps-utils";

/** Rows of a list before "Show all". */
export const LIST_ROWS = 6;

const SQUARE_CLASS: Record<SquareState, string> = {
  none: "border-2 border-dashed border-muted-foreground/70",
  few: "border-2 border-foreground/70",
  covered: "border border-foreground/40",
};

/** The color of a square that is not filled with it: a dot when there is none, a strip when there are a few. */
function SquareColor({ cell, state }: { cell: Pick<CollectionGapCell, "hueFamily" | "lightnessBand">; state: SquareState }) {
  if (state === "covered") return null;
  const backgroundColor = gapCellToSeedHex(cell.hueFamily, cell.lightnessBand);
  return state === "few" ? (
    <span aria-hidden className="absolute inset-x-0 bottom-0 h-3 border-t border-foreground/40" style={{ backgroundColor }} />
  ) : (
    <span
      aria-hidden
      className="absolute bottom-1.5 left-1/2 size-2.5 -translate-x-1/2 rounded-full border border-foreground/40"
      style={{ backgroundColor }}
    />
  );
}

/**
 * The map: a row per hue family, a column per lightness band. Five columns, so all of it fits a
 * phone without scrolling sideways. Below 360 px a row's name stands above its squares, not beside them,
 * so they keep 44 px. The labels are for the eye: every square says its own name.
 */
export function SquareGrid({
  map,
  selectedKey,
  onSelect,
}: {
  map: GapMap;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const cells = new Map(map.analysis.cells.map((cell) => [gapCellKey(cell), cell]));
  return (
    <div
      role="group"
      aria-label="Your colors, by color family and from dark to light"
      className="grid grid-cols-[4.25rem_repeat(5,minmax(2.75rem,1fr))] gap-1 max-[359px]:grid-cols-5 sm:grid-cols-[8.5rem_repeat(5,minmax(2.75rem,1fr))] sm:gap-1.5"
    >
      <span aria-hidden className="max-[359px]:hidden" />
      {LIGHTNESS_BAND_ORDER.map((band) => (
        <span
          key={band}
          aria-hidden
          className="self-end pb-1 text-center text-[11px] font-medium leading-tight text-muted-foreground sm:text-xs"
        >
          {BAND_LABELS[band]}
        </span>
      ))}
      {HUE_FAMILY_ORDER.map((hueFamily) => (
        <Fragment key={hueFamily}>
          <span aria-hidden className="self-center pr-1 text-xs font-medium leading-tight max-[359px]:col-span-full max-[359px]:pt-1 sm:text-sm">
            {/* A zero-width space: "Oranges/Corals" breaks after the slash, not in a word. */}
            {GAP_HUE_META[hueFamily].label.replace("/", "/\u200B")}
          </span>
          {LIGHTNESS_BAND_ORDER.map((lightnessBand) => {
            const key = gapCellKey({ hueFamily, lightnessBand });
            const cell = cells.get(key) ?? { hueFamily, lightnessBand, count: 0 };
            const state = map.states.get(key) ?? "none";
            const selected = key === selectedKey;
            return (
              <button
                key={key}
                type="button"
                aria-label={squareLabel(cell, state)}
                aria-pressed={selected}
                onClick={() => onSelect(key)}
                style={squareStyle(cell, state)}
                className={cn(
                  "relative h-12 overflow-hidden rounded-lg text-center text-base font-bold tabular-nums outline-none",
                  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  state !== "covered" && "pb-3",
                  SQUARE_CLASS[state],
                  selected && "z-10 ring-3 ring-foreground ring-offset-2 ring-offset-card"
                )}
              >
                {squareCount(cell)}
                <SquareColor cell={cell} state={state} />
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/** What the three looks of a square mean. */
export function SquareLegend() {
  const example = { hueFamily: "purples-violets", lightnessBand: "medium" } as const;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
      {(["none", "few", "covered"] as const).map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("relative inline-block size-6 overflow-hidden rounded", SQUARE_CLASS[state])}
            style={squareStyle(example, state)}
          >
            <SquareColor cell={example} state={state} />
          </span>
          {SQUARE_STATE_META[state].label}
        </li>
      ))}
    </ul>
  );
}

/** One polish: its color and name, linking to its page, with `actions` under or beside it. */
export function PolishRow({
  polish,
  hex,
  estimated,
  returnTo,
  actions,
}: {
  polish: Polish;
  hex: string | undefined;
  estimated: boolean;
  /** `returnTo` of the detail link (#348). */
  returnTo: string;
  actions?: ReactNode;
}) {
  const colors = useTwoColors()(polish);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 @sm:flex-nowrap">
      <Link
        href={detailHref(polish.id, returnTo)}
        className="group flex min-h-11 min-w-0 flex-1 basis-full items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring @sm:basis-auto"
      >
        <PolishTip hex={hex} finishes={resolvePolishFinishes(polish)} estimated={estimated} colors={colors} />
        <span className="min-w-0">
          <span className="block font-semibold leading-snug underline decoration-foreground/30 underline-offset-4 group-hover:decoration-foreground">
            {polish.name}
            <ThermalMark polish={polish} />
          </span>
          <span className="block text-sm text-muted-foreground">{polish.brand}</span>
          {colors && <span className="block text-xs text-muted-foreground">{describeTwoColors(colors)}</span>}
          {estimated && (
            <span
              className="block text-xs italic text-muted-foreground"
              title="Guessed from the polish’s name, not measured from the bottle"
            >
              Estimated color
            </span>
          )}
        </span>
        {polish.status === "archived" ? (
          <Badge variant="outline" className="ml-auto shrink-0 text-muted-foreground">
            Had before
          </Badge>
        ) : (
          polish.status && polish.status !== "owned" && <StatusChip status={polish.status} className="ml-auto shrink-0" />
        )}
      </Link>
      {actions && <div className="ml-auto shrink-0">{actions}</div>}
    </li>
  );
}

/** The user's own polishes on a square, the first few until "Show all". */
export function OwnedList({ children }: { children: ReactNode[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="divide-y divide-border/70">{all ? children : children.slice(0, LIST_ROWS)}</ul>
      {!all && children.length > LIST_ROWS && (
        <Button type="button" size="sm" variant="outline" onClick={() => setAll(true)}>
          Show all {children.length}
        </Button>
      )}
    </>
  );
}

/**
 * The squares worth filling, each with why: what the user has there and what the catalog has. "Not
 * for me" leaves the whole color family out: the next yellow is no better to someone who wears none.
 */
export function SuggestionList({
  cells,
  map,
  supply,
  onSelect,
  onNotForMe,
}: {
  cells: readonly CollectionGapCell[];
  map: GapMap;
  supply: Readonly<Record<string, GapCellSupply>>;
  onSelect: (key: string) => void;
  onNotForMe: (family: HueFamily) => void;
}) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
      {cells.map((cell) => {
        const key = gapCellKey(cell);
        return (
          <li key={key} className="flex items-center rounded-lg border border-border bg-card">
            <button
              type="button"
              onClick={() => onSelect(key)}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ColorDot hex={gapCellToSeedHex(cell.hueFamily, cell.lightnessBand)} size="lg" className="shrink-0" />
              <span className="min-w-0">
                <span className="block font-semibold leading-snug">{squareName(cell)}</span>
                <span className="block text-sm text-muted-foreground">
                  {map.states.get(key) === "none" ? "None yet" : `You have ${cell.count}`} ·{" "}
                  {(supply[key]?.available ?? 0).toLocaleString("en-US")} in the catalog
                </span>
              </span>
            </button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="shrink-0 px-2 text-xs text-muted-foreground"
              aria-label={`Not for me: stop suggesting ${familyName(cell.hueFamily)}`}
              onClick={() => onNotForMe(cell.hueFamily)}
            >
              Not for me
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** The color families left out of the suggestions, each with the way back. */
export function NotForMeList({
  families,
  onSuggestAgain,
}: {
  families: readonly HueFamily[];
  onSuggestAgain: (family: HueFamily) => void;
}) {
  if (families.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <p>Not suggested on this device:</p>
      <ul className="flex flex-wrap gap-2">
        {families.map((family) => (
          <li key={family}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`${GAP_HUE_META[family].label}: suggest again`}
              onClick={() => onSuggestAgain(family)}
            >
              {GAP_HUE_META[family].label}
              <Undo2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
