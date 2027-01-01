import { useState } from "react";
import { MatchesWhen, ThermalMark } from "@/components/thermal-mark";
import { PolishSwatch, SwatchWords } from "@/components/polish-tip";
import Link from "next/link";
import type { Polish } from "swatchwatch-shared";
import { describeHexColor, resolveDisplayHex, shownCollection } from "swatchwatch-shared";
import { Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuantityControls } from "@/components/quantity-controls";
import { isOwnedPolish } from "@/lib/inventory-status";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { FinishBadges } from "@/components/finish-badges";
import type { FinishTypeLike } from "@/lib/finish-options";
import { colorWords, matchPercent } from "@/lib/color-search-match";
import { detailHref } from "@/lib/detail-href";

interface ColorSearchResultsProps {
  polishes: (Polish & {
    /** OKLAB distance to the nearest color of the list. */
    distance: number;
    /** The hex is only a guess from the color name (`isEstimatedDisplayHex`): no match %. */
    estimated: boolean;
    matchedHarmonyHex: string;
    matchedHarmonyIndex: number;
  })[];
  harmonyColors: string[];
  /** Said above the list instead of its length, which over the whole catalog is only what was fetched. */
  countLabel?: string;
  /** Said under the last row, when the list ends before the matching polishes do. */
  endLabel?: string;
  showMatchDots?: boolean;
  /** Reference finish rows used for finish badge labels. */
  finishTypes?: readonly FinishTypeLike[] | null;
  focusedTargetHex?: string | null;
  onQuantityChange?: (polishId: string, delta: number) => void;
  /** True while an Add for this polish waits on the add-guard dupe check (#266). */
  isAddPending?: (polishId: string) => boolean;
  /** True while a change of this polish is being saved: its stepper is disabled. */
  isSaving?: (polishId: string) => boolean;
  onAddFocus?: (hex: string) => void;
  /** Header dot hover — affects wheel marker + table filter */
  onSwatchHover?: (hex: string) => void;
  onSwatchLeave?: () => void;
  onSwatchClick?: (hex: string) => void;
  onColorSelect?: (hex: string) => void;
  /** Row color dot hover — affects wheel marker only */
  onColorHover?: (hex: string) => void;
  onColorLeave?: () => void;
  /** `returnTo` for the detail links (#348); defaults to the current page. */
  returnTo?: string;
  /** The catalog rows for the current colors are still loading: rows are dimmed. */
  provisional?: boolean;
}

/**
 * Rows rendered at first and per "Show more". The list holds the whole owned collection, so
 * rendering every row (thumbnail, controls) on each color change would grow with the collection.
 */
export const COLOR_SEARCH_RESULTS_PAGE_SIZE = 30;

/**
 * Render a searchable list of polishes with color swatches, match indicators, ownership and quantity controls.
 *
 * Renders a header row of harmony color swatches and a scrolling list of polish rows. Each row shows an optional swatch image, a color dot (and optional matched-harmony dot), name/brand/collection, finish badge, match percentage ("Estimated color" for a name-guessed hex), ownership indicator, and optional controls to add to focused colors or change collection quantity.
 *
 * @param polishes - Array of polish objects augmented with `distance`, `matchedHarmonyHex`, and `matchedHarmonyIndex`.
 * @param harmonyColors - Array of hex color strings used to render the header swatches.
 * @param countLabel - Replaces the number of rows above the list.
 * @param endLabel - Said under the last row.
 * @param finishTypes - Optional reference finish rows used for finish badge labels.
 * @param showMatchDots - When true and more than one harmony color exists, show a small matched-harmony dot for each polish.
 * @param focusedTargetHex - Hex string of the currently focused harmony swatch; used to highlight the corresponding header swatch.
 * @param onQuantityChange - Optional handler invoked as `(polishId, delta)` when quantity is incremented/decremented/added.
 * @param onAddFocus - Optional handler invoked with a hex string when the "add to focused colors" button is pressed.
 * @param onSwatchHover - Optional handler invoked with a hex string when a header swatch is hovered.
 * @param onSwatchLeave - Optional handler invoked when a header swatch hover ends.
 * @param onSwatchClick - Optional handler invoked with a hex string when a header swatch is clicked.
 * @param onColorSelect - Optional handler invoked with a hex string when a swatch or matched-harmony dot is clicked.
 * @param onColorHover - Optional handler invoked with a hex string when a swatch or matched-harmony dot is hovered.
 * @param onColorLeave - Optional handler invoked when a swatch or matched-harmony dot hover ends.
 * @param provisional - When true, the rows are dimmed and marked busy (catalog matches still loading).
 * @returns A React node containing the rendered color search results list.
 */
export function ColorSearchResults({
  polishes,
  harmonyColors,
  countLabel,
  endLabel,
  showMatchDots = false,
  finishTypes,
  focusedTargetHex,
  onQuantityChange,
  isAddPending,
  isSaving,
  onAddFocus,
  onSwatchHover,
  onSwatchLeave,
  onSwatchClick,
  onColorSelect,
  onColorHover,
  onColorLeave,
  returnTo,
  provisional = false,
}: ColorSearchResultsProps) {
  const [visibleCount, setVisibleCount] = useState(COLOR_SEARCH_RESULTS_PAGE_SIZE);

  const showMatchDot = showMatchDots && harmonyColors.length > 1;
  const visiblePolishes = polishes.slice(0, visibleCount);
  const hiddenCount = polishes.length - visiblePolishes.length;

  return (
    <div
      className={`space-y-1 transition-opacity duration-200 ${provisional ? "opacity-60 delay-150" : "opacity-100"}`}
      aria-busy={provisional}
    >
      <div className="flex flex-wrap items-center gap-2 pb-2">
        {showMatchDots &&
          harmonyColors.map((hex, i) => (
            // Touch: 44 px to tap around the dot.
            <button
              key={i}
              type="button"
              aria-label={`Show only polishes near ${colorWords(hex)}`}
              aria-pressed={focusedTargetHex === hex}
              title={colorWords(hex)}
              className="group flex size-6 shrink-0 items-center justify-center rounded-full outline-none pointer-coarse:size-11"
              onMouseEnter={() => onSwatchHover?.(hex)}
              onMouseLeave={onSwatchLeave}
              onClick={() => onSwatchClick?.(hex)}
            >
              <span
                data-dot=""
                className={`size-6 rounded-full transition-shadow group-focus-visible:ring-2 group-focus-visible:ring-ring pointer-coarse:size-8 ${
                  focusedTargetHex === hex
                    ? "border-2 border-white ring-2 ring-brand-purple/75"
                    : "border border-border"
                }`}
                style={{ backgroundColor: hex }}
              />
            </button>
          ))}
        <p className="text-xs text-muted-foreground">
          {countLabel ?? `${polishes.length.toLocaleString()} ${polishes.length === 1 ? "polish" : "polishes"}`}
        </p>
      </div>
      {visiblePolishes.map((polish) => {
        const owned = isOwnedPolish(polish);
        return (
          <div
            key={polish.id}
            className="flex flex-wrap items-center gap-3 rounded-md p-2 transition-colors hover:bg-muted sm:flex-nowrap"
          >
            <Link
              href={detailHref(polish.id, returnTo)}
              className="flex min-w-0 flex-1 basis-full items-center gap-3 sm:basis-auto"
            >
              <span
                onMouseEnter={() => { const h = resolveDisplayHex(polish); if (h) onColorHover?.(h); }}
                onMouseLeave={onColorLeave}
                onClick={(e) => {
                  const h = resolveDisplayHex(polish);
                  if (!h) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onColorSelect?.(h);
                }}
              >
                <PolishSwatch polish={polish} decorative />
              </span>
              {showMatchDot && (
                <span
                  className="inline-block h-3 w-3 shrink-0 rounded-full border border-border"
                  style={{ backgroundColor: polish.matchedHarmonyHex }}
                  title={`Closest to the ${describeHexColor(polish.matchedHarmonyHex)}`}
                  onMouseEnter={() => onColorHover?.(polish.matchedHarmonyHex)}
                  onMouseLeave={onColorLeave}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onColorSelect?.(polish.matchedHarmonyHex);
                  }}
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="flex items-center font-medium">
                  <span className="truncate">{polish.name}</span>
                  <SwatchWords polish={polish} />
                  <ThermalMark polish={polish} />
                </p>
                <p className="truncate text-sm text-muted-foreground">
                  {owned && <span className="font-medium text-emerald-700 dark:text-emerald-300">Owned · </span>}
                  {polish.brand}
                  {shownCollection(polish) ? ` · ${shownCollection(polish)}` : ""}
                </p>
                <MatchesWhen polish={polish} />
              </div>
              {polish.swatchImageUrl && (
                <SwatchThumbnail
                  src={polish.swatchImageUrl}
                  displaySize={40}
                  alt=""
                  hideWhenMissing
                  className="hidden size-10 shrink-0 rounded-md object-cover sm:block"
                />
              )}
              <FinishBadges polish={polish} finishTypes={finishTypes} max={2} className="hidden shrink-0 justify-end 2xl:inline-flex" />
              {polish.estimated ? (
                <span
                  className="shrink-0 text-right text-xs italic text-muted-foreground"
                  title="Estimated color: guessed from the shade name, not measured from the bottle"
                >
                  Estimated color
                </span>
              ) : (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground w-12 text-right">
                  {matchPercent(polish.distance)}%
                </span>
              )}
            </Link>

            {/* Quantity controls. Phones: they wrap onto a second line, right-aligned under the name. */}
            {(onAddFocus || onQuantityChange) && (
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {onAddFocus && resolveDisplayHex(polish) && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Add the color of ${polish.name} to your palette`}
                    title="Add this color to your palette"
                    onClick={() => {
                      const h = resolveDisplayHex(polish);
                      if (h) onAddFocus(h);
                    }}
                  >
                    <Palette className="size-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            )}
            {onQuantityChange && (
              <div className="flex shrink-0 justify-end sm:min-w-[92px]">
                <QuantityControls
                  owned={owned}
                  quantity={polish.quantity ?? 0}
                  onIncrement={() => onQuantityChange(polish.id, 1)}
                  onDecrement={() => onQuantityChange(polish.id, -1)}
                  onAdd={() => onQuantityChange(polish.id, 1)}
                  addPending={isAddPending?.(polish.id) ?? false}
                  label={`${polish.brand} ${polish.name}`}
                  disabled={isSaving?.(polish.id) ?? false}
                />
              </div>
            )}
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <div className="flex justify-center pt-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setVisibleCount((count) => count + COLOR_SEARCH_RESULTS_PAGE_SIZE)}
          >
            {hiddenCount <= COLOR_SEARCH_RESULTS_PAGE_SIZE
              ? `Show ${hiddenCount} more`
              : `Show ${COLOR_SEARCH_RESULTS_PAGE_SIZE} more`}
          </Button>
        </div>
      )}
      {hiddenCount <= 0 && endLabel && <p className="pt-2 text-center text-xs text-muted-foreground">{endLabel}</p>}
    </div>
  );
}
