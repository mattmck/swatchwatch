"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import Image from "next/image";
import Link from "next/link";
import type { ExtractedColor, MatchConfidence, PolishMatch } from "swatchwatch-shared";
import { isEstimatedDisplayHex, resolveDisplayHex } from "swatchwatch-shared";
import { ArrowDown, Camera, Crop, EyeOff, ImageUp, Loader2, Minus, Plus, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { POLISH_STATUS_LABELS } from "@/lib/inventory-status";
import { finishBadgeClassName, finishLabel } from "@/lib/constants";
import {
  centerRegionOn,
  describeRegion,
  dragCorner,
  isTap,
  moveRegion,
  REGION_CORNERS,
  regionForKey,
  regionFromDrag,
  regionGripAt,
  regionStyle,
  scaleRegion,
  type ImageRegion,
  type Point,
  type RegionCorner,
} from "@/lib/image-region";
import { MATCH_PHOTO_ACCEPT } from "@/lib/match-photo";
import { matchPlaceId } from "@/lib/photo-match-url";
import {
  PALETTE_KIND_LABELS,
  paletteChipState,
  paletteColorKind,
  type PaletteSelection,
} from "@/lib/photo-match";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { cn } from "@/lib/utils";
import { colorName, CONFIDENCE_META, formatFraction, matchPercent } from "./match-utils";
import { detailHref } from "@/lib/detail-href";

// ── Upload ───────────────────────────────────────────────────────────────────

/** How the photo was picked (`upload` also covers drag-and-drop). */
export type ImageSource = "upload" | "camera";

type ImageDropZoneProps = {
  onFile: (file: File, source: ImageSource) => void;
  disabled?: boolean;
  /** Compact variant shown once an image has been chosen. */
  compact?: boolean;
};

/**
 * "Choose photo" (library/file picker), "Take photo" on touch devices (rear camera via `capture`,
 * which a computer ignores) and, with a mouse, a drop target.
 */
export function ImageDropZone({ onFile, disabled = false, compact = false }: ImageDropZoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(files: FileList | null, source: ImageSource) {
    const file = files?.[0];
    if (file) onFile(file, source);
  }

  const buttons = (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button
        type="button"
        variant={compact ? "outline" : "default"}
        size={compact ? "sm" : "default"}
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        className={compact ? undefined : "bg-gradient-brand text-white shadow-glow-brand hover:opacity-90"}
      >
        <Upload aria-hidden="true" />
        {compact ? "Choose another" : "Choose photo"}
      </Button>
      <Button
        type="button"
        variant="outline"
        size={compact ? "sm" : "default"}
        disabled={disabled}
        onClick={() => cameraInputRef.current?.click()}
        className="hidden pointer-coarse:inline-flex"
      >
        <Camera aria-hidden="true" />
        Take photo
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept={MATCH_PHOTO_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          handleFiles(event.target.files, "upload");
          event.target.value = "";
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          handleFiles(event.target.files, "camera");
          event.target.value = "";
        }}
      />
    </div>
  );

  if (compact) return buttons;

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!disabled) handleFiles(event.dataTransfer.files, "upload");
      }}
      className={cn(
        "flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors",
        dragging
          ? "border-brand-purple bg-brand-pink-light/40 dark:bg-brand-purple/20"
          : "border-brand-purple/25 bg-muted/30",
      )}
    >
      <div className="inline-flex size-14 items-center justify-center rounded-full bg-gradient-brand-soft shadow-glow-brand">
        <ImageUp className="size-6 text-brand-purple-deep dark:text-brand-lilac" aria-hidden="true" />
      </div>
      <div>
        <p className="font-semibold">Start with a photo</p>
        <p className="mt-1 text-sm text-muted-foreground">
          An outfit, flowers, a logo: anything with colors you want to match.
        </p>
        <p className="mt-1 text-sm text-muted-foreground pointer-coarse:hidden">You can also drop one here.</p>
      </div>
      {buttons}
      <p className="text-xs text-muted-foreground">
        Your photo is analyzed in memory and never saved.
      </p>
    </div>
  );
}

// ── Preview and "Pick an area" ───────────────────────────────────────────────

const AREA_HINT = "Drag the box or its corners, or tap the spot you want to match.";
const AREA_KEYS_HINT = "Arrow keys move the box. Shift and an arrow key change its size. Enter matches it.";

type PhotoPreviewProps = {
  src: string;
  /** `src` is only the picked area of the photo. */
  cropped: boolean;
  width: number;
  height: number;
  /** The photo is drawn, and takes up its room. */
  onShown: () => void;
  /** The box being placed (image fractions); null when no area is being picked. */
  region: ImageRegion | null;
  onRegionChange: (region: ImageRegion) => void;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * The photo. It only takes touches while an area is being picked (#989), so a finger scrolls the
 * page past it at any other time.
 */
export function PhotoPreview({
  src,
  cropped,
  width,
  height,
  region,
  onShown,
  onRegionChange,
  onConfirm,
  onCancel,
}: PhotoPreviewProps) {
  return (
    <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-xl border">
      <Image
        src={src}
        alt={cropped ? "The area you picked from your photo" : "Your photo"}
        width={width}
        height={height}
        unoptimized
        draggable={false}
        onLoad={onShown}
        className="block h-auto max-h-80 w-auto max-w-full object-contain"
      />
      {region && (
        <AreaPicker region={region} onRegionChange={onRegionChange} onConfirm={onConfirm} onCancel={onCancel} />
      )}
    </div>
  );
}

type Drag = { pointerId: number; grip: RegionCorner | "move" | "draw"; start: Point; from: ImageRegion };

const CORNER_CLASS: Record<RegionCorner, string> = {
  nw: "-left-1 -top-1",
  ne: "-right-1 -top-1",
  sw: "-bottom-1 -left-1",
  se: "-bottom-1 -right-1",
};

/**
 * The box over the photo: drag it, its corners, or a new one; tap to bring it to a spot; or focus
 * it and use the arrow keys (`role="application"` makes screen readers pass those on).
 */
function AreaPicker({
  region,
  onRegionChange,
  onConfirm,
  onCancel,
}: Pick<PhotoPreviewProps, "onRegionChange" | "onConfirm" | "onCancel"> & { region: ImageRegion }) {
  const layerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const hintId = useId();

  useEffect(() => {
    boxRef.current?.focus({ preventScroll: true });
    // The button that starts this is below the photo, which may have been scrolled away.
    layerRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  function locate(event: ReactPointerEvent<HTMLDivElement>): { point: Point; width: number; height: number } | null {
    const rect = layerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return { point: { x: event.clientX - rect.left, y: event.clientY - rect.top }, width: rect.width, height: rect.height };
  }

  function handleMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const at = locate(event);
    if (!drag || !at || event.pointerId !== drag.pointerId) return;
    const dx = (at.point.x - drag.start.x) / at.width;
    const dy = (at.point.y - drag.start.y) / at.height;
    if (drag.grip === "move") onRegionChange(moveRegion(drag.from, dx, dy));
    else if (drag.grip === "draw") {
      const drawn = regionFromDrag(drag.start, at.point, at.width, at.height);
      if (drawn) onRegionChange(drawn);
    } else onRegionChange(dragCorner(drag.from, drag.grip, dx, dy));
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = regionForKey(region, event.key, event.shiftKey);
    if (next) onRegionChange(next);
    else if (event.key === "Enter") onConfirm();
    else if (event.key === "Escape") onCancel();
    else return;
    event.preventDefault();
  }

  return (
    <div
      ref={layerRef}
      className="absolute inset-0 scroll-mt-20 cursor-crosshair touch-none select-none overflow-hidden"
      onPointerDown={(event) => {
        if (event.button !== 0 || dragRef.current) return;
        const at = locate(event);
        if (!at) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        boxRef.current?.focus({ preventScroll: true });
        dragRef.current = {
          pointerId: event.pointerId,
          grip: regionGripAt(at.point, region, at.width, at.height) ?? "draw",
          start: at.point,
          from: region,
        };
      }}
      // A press beside the box would take the focus, and the arrow keys with it.
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={handleMove}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (event.pointerId !== drag?.pointerId) return;
        dragRef.current = null;
        const at = locate(event);
        // A tap brings the box to the spot, wherever it is: beside the box, inside it or on a corner.
        if (!at || !isTap(drag.start, at.point)) return;
        onRegionChange(centerRegionOn(drag.from, { x: at.point.x / at.width, y: at.point.y / at.height }));
      }}
      onPointerCancel={(event) => {
        if (event.pointerId === dragRef.current?.pointerId) dragRef.current = null;
      }}
    >
      {/* The huge spread shadow dims everything outside the box (the layer clips it). */}
      <div
        ref={boxRef}
        role="application"
        aria-roledescription="movable box"
        aria-label="Area to match"
        aria-describedby={hintId}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="absolute cursor-move rounded-sm border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] outline-none focus-visible:border-brand-purple focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
        style={regionStyle(region)}
      >
        {REGION_CORNERS.map((corner) => (
          <span
            key={corner}
            aria-hidden="true"
            className={cn("absolute size-3 rounded-[3px] border border-black/40 bg-white", CORNER_CLASS[corner])}
          />
        ))}
      </div>
      <p id={hintId} hidden>
        {AREA_KEYS_HINT}
      </p>
      <p className="sr-only" aria-live="polite">
        {describeRegion(region)}
      </p>
    </div>
  );
}

type MatchProgressProps = {
  ref: Ref<HTMLDivElement>;
  /** What was found (`matchSummary`), or null while there is no answer. */
  summary: string | null;
  failed: boolean;
  onShow: () => void;
  onRetry: () => void;
};

/**
 * The line under the photo while the results are below it: what the match is doing, then the way to
 * the list (#1016). The results card says the same to a screen reader, so this has no live region.
 */
export function MatchProgress({ ref, summary, failed, onShow, onRetry }: MatchProgressProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-label="Your match"
      className="flex min-h-11 scroll-mb-4 items-center justify-center gap-3 text-sm outline-none xl:hidden"
    >
      {summary !== null ? (
        <Button type="button" onClick={onShow}>
          {summary}
          <ArrowDown aria-hidden="true" />
        </Button>
      ) : failed ? (
        <>
          <p>Your photo couldn’t be matched.</p>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </>
      ) : (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Finding matches…
        </p>
      )}
    </div>
  );
}

type AreaControlsProps = {
  /** The box being placed, or null when no area is being picked. */
  region: ImageRegion | null;
  /** True when the results describe an area and not the whole photo. */
  focused: boolean;
  disabled?: boolean;
  onPick: () => void;
  onRegionChange: (region: ImageRegion) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onUseWholePhoto: () => void;
};

/** The buttons under the photo: start picking, then size, match or cancel. */
export function AreaControls({
  region,
  focused,
  disabled,
  onPick,
  onRegionChange,
  onConfirm,
  onCancel,
  onUseWholePhoto,
}: AreaControlsProps) {
  const pickRef = useRef<HTMLDivElement>(null);
  const pickingRef = useRef(false);
  const picking = region !== null;

  // The buttons that ended the picking are gone: keep the keyboard where it started.
  useEffect(() => {
    if (pickingRef.current && !picking && (!document.activeElement || document.activeElement === document.body)) {
      pickRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    pickingRef.current = picking;
  }, [picking]);

  if (region) {
    return (
      <div className="space-y-3">
        <p className="text-center text-sm text-muted-foreground">
          {AREA_HINT} <span className="pointer-coarse:hidden">{AREA_KEYS_HINT}</span>
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => onRegionChange(scaleRegion(region, 0.8))}>
            <Minus aria-hidden="true" />
            Smaller
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onRegionChange(scaleRegion(region, 1.25))}>
            <Plus aria-hidden="true" />
            Larger
          </Button>
          <Button type="button" size="sm" onClick={onConfirm}>
            <Crop aria-hidden="true" />
            Match this area
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 text-center">
      <p className="text-sm text-muted-foreground">
        {focused ? "Matching the area you picked." : "Only want one nail or one flower matched?"}
      </p>
      <div ref={pickRef} className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onPick}>
          <Crop aria-hidden="true" />
          {focused ? "Change the area" : "Pick an area"}
        </Button>
        {focused && (
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onUseWholePhoto}>
            Use the whole photo
          </Button>
        )}
      </div>
    </div>
  );
}

// ── Palette ──────────────────────────────────────────────────────────────────

type ExtractedPaletteProps = {
  colors: ExtractedColor[];
  selection: PaletteSelection;
  /** Each color in words, by uppercase hex (`nameColors`). */
  names: Map<string, string>;
  onToggle: (hex: string) => void;
};

/**
 * One chip per extracted color. Tapping a chip takes it out of matching (or puts it back);
 * background and skin colors start hidden (dashed, dimmed) and can be tapped back in.
 */
export function ExtractedPalette({ colors, selection, names, onToggle }: ExtractedPaletteProps) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Colors used for matching">
      {colors.map((color) => {
        const state = paletteChipState(color, colors, selection);
        const active = state === "active";
        const kind = PALETTE_KIND_LABELS[paletteColorKind(color)];
        const name = names.get(color.hex.toUpperCase()) ?? colorName(color.hex);
        const share = formatFraction(color.fraction);
        return (
          <button
            key={color.hex}
            type="button"
            onClick={() => onToggle(color.hex)}
            aria-pressed={active}
            // Starts with the text on the chip, as it stands there, for voice control (#1016).
            aria-label={
              state === "hidden"
                ? `${name} ${kind.toLowerCase()}, left out, ${share} of the photo`
                : `${name} ${share} of the photo`
            }
            className={cn(
              "group relative flex h-20 w-[5.5rem] flex-col overflow-hidden rounded-xl border text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "border-brand-purple/40 hover:-translate-y-0.5 hover:shadow-glow-purple"
                : "border-dashed border-muted-foreground/60",
            )}
          >
            <span className={cn("relative block flex-1", !active && "opacity-45")} style={{ backgroundColor: color.hex }} />
            {!active && (
              <span className="absolute left-1/2 top-2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full bg-background/90">
                {state === "dropped" ? (
                  <X className="size-4" aria-hidden="true" />
                ) : (
                  <EyeOff className="size-4" aria-hidden="true" />
                )}
              </span>
            )}
            <span className="block w-full bg-card px-1.5 py-1 text-[11px] leading-tight">
              <span className="block truncate font-medium text-foreground">{name}</span>{" "}
              <span className="block truncate tabular-nums text-muted-foreground">{state === "hidden" ? kind : share}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

export function ConfidenceBadge({ confidence }: { confidence: PolishMatch["confidence"] }) {
  const meta = CONFIDENCE_META[confidence];
  return (
    <Badge className={cn("shrink-0", meta.badgeClassName)} title={meta.description}>
      {meta.label}
    </Badge>
  );
}

/** Grade and match %, or "Estimated color" for a hex guessed from the shade's name, as in Color Search. */
function MatchScore({ match }: { match: PolishMatch }) {
  if (isEstimatedDisplayHex(match.polish)) {
    return (
      <span
        className="text-xs italic text-muted-foreground"
        title="Estimated color: guessed from the shade name, not measured from the bottle"
      >
        Estimated color
      </span>
    );
  }
  return (
    <>
      <ConfidenceBadge confidence={match.confidence} />
      <span className="min-w-10 text-right text-xs tabular-nums text-muted-foreground">{matchPercent(match.distance)}%</span>
    </>
  );
}

/** What each grade means, shown above the results. */
export function ConfidenceLegend({ counts }: { counts?: Record<MatchConfidence, number> }) {
  const grades: MatchConfidence[] = ["high", "medium", "low"];
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground" aria-label="What the grades mean">
      {grades.map((grade) => (
        <div key={grade} className="flex items-center gap-2">
          <dt>
            <ConfidenceBadge confidence={grade} />
          </dt>
          <dd>
            {CONFIDENCE_META[grade].description}
            {counts ? <span className="tabular-nums"> · {counts[grade]}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The photo's color and the polish's color side by side, so they can be compared at any width. */
function ColorPair({ photoHex, polishHex }: { photoHex: string; polishHex: string }) {
  const label = `Photo color: ${colorName(photoHex).toLowerCase()}. Polish color: ${colorName(polishHex).toLowerCase()}.`;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid="color-pair"
      className="flex h-11 w-16 shrink-0 overflow-hidden rounded-md border border-border"
    >
      <span className="flex-1" style={{ backgroundColor: photoHex }} />
      <span className="flex-1" style={{ backgroundColor: polishHex }} />
    </span>
  );
}

type MatchResultsListProps = {
  matches: PolishMatch[];
  /** Which list this is, for the ids of its rows (`matchPlaceId`). */
  list: string;
  /** The page at one of the rows, where the polish's page leads back to. */
  placeHref: (list: string, polishId: string) => string;
  /** Say which polishes are owned; not said where all of them are. */
  showOwned: boolean;
  /** Row actions (wishlist / own / menu), rendered outside the detail link. */
  renderActions?: (match: PolishMatch, rank: number) => ReactNode;
  /** The detail link of a row was followed. */
  onOpen?: (match: PolishMatch, rank: number) => void;
};

/** Ranked match rows: photo color | polish color, name/brand, product photo, status, finish, grade, actions. */
export function MatchResultsList({
  matches,
  list,
  placeHref,
  showOwned,
  renderActions,
  onOpen,
}: MatchResultsListProps) {
  return (
    <ul className="@container space-y-1">
      {matches.map((match, index) => {
        const { polish, matchedColor } = match;
        const polishHex = resolveDisplayHex(polish);
        const rank = index + 1;
        const status = polish.status && (showOwned || polish.status !== "owned") ? POLISH_STATUS_LABELS[polish.status] : null;
        const finish = polish.finish ? finishLabel(polish.finish) : null;
        return (
          <li
            key={polish.id}
            id={matchPlaceId(list, polish.id)}
            className="flex scroll-mt-40 flex-wrap items-center gap-x-2 rounded-md transition-colors hover:bg-muted"
          >
            <Link
              href={detailHref(polish.id, placeHref(list, polish.id))}
              onClick={() => onOpen?.(match, rank)}
              className="flex min-w-[14rem] flex-1 items-center gap-3 overflow-hidden p-2"
            >
              {polishHex && <ColorPair photoHex={matchedColor} polishHex={polishHex} />}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{polish.name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {polish.brand}
                  {polish.collection ? ` · ${polish.collection}` : ""}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 @md:hidden">
                  <MatchScore match={match} />
                </div>
                {(status || finish) && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground @2xl:hidden">
                    {[status, finish].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              {polish.swatchImageUrl && (
                <SwatchThumbnail
                  src={polish.swatchImageUrl}
                  displaySize={40}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-md border object-cover"
                />
              )}
              {status && (
                <Badge variant="outline" className="hidden shrink-0 @2xl:inline-flex">
                  {status}
                </Badge>
              )}
              {polish.finish && (
                <Badge className={cn("hidden shrink-0 @2xl:inline-flex", finishBadgeClassName(polish.finish))}>
                  {finish}
                </Badge>
              )}
              <span className="hidden shrink-0 items-center gap-2 @md:flex">
                <MatchScore match={match} />
              </span>
            </Link>
            {renderActions && <div className="ml-auto shrink-0 px-2 py-1">{renderActions(match, rank)}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// ── Empty state ──────────────────────────────────────────────────────────────

type MatchEmptyStateProps = {
  title: string;
  description: string;
  /** Primary button (an in-page action such as switching scope). */
  actionLabel?: string;
  onAction?: () => void;
  /** Optional secondary link (for example "Scan a bottle"). */
  linkLabel?: string;
  linkHref?: string;
};

/** Compact empty state for the results card, with an in-page action and an optional link. */
export function MatchEmptyState({ title, description, actionLabel, onAction, linkLabel, linkHref }: MatchEmptyStateProps) {
  return (
    <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-brand-purple/25 bg-muted/20 px-4 py-8 text-center">
      <div>
        <p className="font-semibold text-foreground">{title}</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
      </div>
      {(actionLabel || linkLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <Button type="button" size="sm" onClick={onAction} className="bg-gradient-brand text-white shadow-glow-brand hover:opacity-90">
              {actionLabel}
            </Button>
          )}
          {linkLabel && linkHref && (
            <Button asChild size="sm" variant="outline">
              <Link href={linkHref}>{linkLabel}</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
