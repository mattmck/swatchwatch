import {
  swatchWatchBrandPalette,
  swatchWatchIconSpecs,
  type BrandShape,
  type SwatchWatchIconName,
} from "swatchwatch-shared";
import { cn } from "@/lib/utils";

interface SwatchWatchIconProps {
  name?: SwatchWatchIconName;
  size?: number;
  className?: string;
  title?: string;
}

interface SwatchWatchWordmarkProps {
  icon?: SwatchWatchIconName;
  iconSize?: number;
  className?: string;
  textClassName?: string;
}

function renderShape(shape: BrandShape, key: string) {
  if (shape.kind === "rect") {
    return (
      <rect
        key={key}
        x={shape.x}
        y={shape.y}
        width={shape.width}
        height={shape.height}
        rx={shape.rx}
        fill={shape.fill}
        stroke={shape.stroke}
        strokeWidth={shape.strokeWidth}
        strokeLinecap={shape.strokeLinecap}
        strokeLinejoin={shape.strokeLinejoin}
        opacity={shape.opacity}
        transform={shape.transform}
      />
    );
  }

  if (shape.kind === "circle") {
    return (
      <circle
        key={key}
        cx={shape.cx}
        cy={shape.cy}
        r={shape.r}
        fill={shape.fill}
        stroke={shape.stroke}
        strokeWidth={shape.strokeWidth}
        strokeLinecap={shape.strokeLinecap}
        strokeLinejoin={shape.strokeLinejoin}
        opacity={shape.opacity}
        transform={shape.transform}
      />
    );
  }

  if (shape.kind === "line") {
    return (
      <line
        key={key}
        x1={shape.x1}
        y1={shape.y1}
        x2={shape.x2}
        y2={shape.y2}
        fill={shape.fill}
        stroke={shape.stroke}
        strokeWidth={shape.strokeWidth}
        strokeLinecap={shape.strokeLinecap}
        strokeLinejoin={shape.strokeLinejoin}
        opacity={shape.opacity}
        transform={shape.transform}
      />
    );
  }

  return (
    <path
      key={key}
      d={shape.d}
      fill={shape.fill}
      stroke={shape.stroke}
      strokeWidth={shape.strokeWidth}
      strokeLinecap={shape.strokeLinecap}
      strokeLinejoin={shape.strokeLinejoin}
      opacity={shape.opacity}
      transform={shape.transform}
    />
  );
}

export function SwatchWatchIcon({
  name = "monogram",
  size = 32,
  className,
  title,
}: SwatchWatchIconProps) {
  const spec = swatchWatchIconSpecs[name];

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={spec.viewBox}
      fill="none"
      role={title ? "img" : "presentation"}
      aria-label={title}
      aria-hidden={!title}
    >
      {spec.shapes.map((shape, index) => renderShape(shape, `${name}-${index}`))}
    </svg>
  );
}

export function SwatchWatchWordmark({
  icon = "monogram",
  iconSize = 32,
  className,
  textClassName,
}: SwatchWatchWordmarkProps) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <SwatchWatchIcon name={icon} size={iconSize} title="SwatchWatch logo" />
      <span
        className={cn(
          "inline-flex items-center text-base font-semibold tracking-tight",
          textClassName
        )}
        style={{ color: swatchWatchBrandPalette.ink }}
      >
        <span>
          <span style={{ color: swatchWatchBrandPalette.pink }}>S</span>
          watch
        </span>
        <span className="mx-0.5" aria-hidden="true">
          {" "}
        </span>
        <span className="relative inline-block">
          <span
            className="inline-block -skew-x-6 italic font-extrabold"
            style={{
              color: "transparent",
              backgroundImage:
                "linear-gradient(180deg, #ff76cb 0%, #ff4fb8 30%, #bf1b8f 58%, #7b2eff 100%)",
              backgroundClip: "text",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              textShadow:
                "0 1px 0 rgba(255,255,255,0.75), 0 2px 6px rgba(123,46,255,0.25)",
            }}
          >
            W
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-2 top-[58%] h-[2px] w-4 -rotate-[30deg] rounded-full"
            style={{
              background:
                "linear-gradient(90deg, rgba(255,179,227,0.15) 0%, #ff8ed5 40%, #ff4fb8 100%)",
            }}
          />
        </span>
        <span>atch</span>
      </span>
    </span>
  );
}

export function SwatchWatchGraphicSet({
  className,
}: {
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <SwatchWatchIcon name="app" size={52} title="SwatchWatch app icon" />
      <SwatchWatchIcon name="monogram" size={44} title="SW monogram" />
      <SwatchWatchIcon name="swatch" size={36} title="Color swatch icon" />
      <SwatchWatchIcon name="brush" size={36} title="Nail brush icon" />
    </div>
  );
}
