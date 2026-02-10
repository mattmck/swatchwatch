export const swatchWatchBrandPalette = {
  pink: "#ff4fb8",
  pinkLight: "#ffd7f0",
  pinkSoft: "#ffb3e3",
  purple: "#7b2eff",
  purpleDeep: "#42107e",
  lilac: "#c5a6ff",
  white: "#ffffff",
  ink: "#22123b",
} as const;

type CommonShapeProps = {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  opacity?: number;
  transform?: string;
};

export type BrandRectShape = CommonShapeProps & {
  kind: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
};

export type BrandCircleShape = CommonShapeProps & {
  kind: "circle";
  cx: number;
  cy: number;
  r: number;
};

export type BrandPathShape = CommonShapeProps & {
  kind: "path";
  d: string;
};

export type BrandLineShape = CommonShapeProps & {
  kind: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type BrandShape =
  | BrandRectShape
  | BrandCircleShape
  | BrandPathShape
  | BrandLineShape;

export interface BrandIconSpec {
  viewBox: string;
  shapes: readonly BrandShape[];
}

const monogramSpec: BrandIconSpec = {
  viewBox: "0 0 128 128",
  shapes: [
    {
      kind: "circle",
      cx: 64,
      cy: 64,
      r: 56,
      fill: swatchWatchBrandPalette.pinkLight,
      stroke: swatchWatchBrandPalette.purple,
      strokeWidth: 4,
    },
    {
      kind: "circle",
      cx: 84,
      cy: 45,
      r: 25,
      fill: swatchWatchBrandPalette.lilac,
      opacity: 0.6,
    },
    {
      kind: "path",
      d: "M47 34C34 34 26 41 26 50C26 58 31 63 43 66C53 69 60 72 60 80C60 88 53 94 42 94C31 94 22 89 19 79",
      fill: "none",
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 8,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    {
      kind: "path",
      d: "M66 43L73 94",
      fill: "none",
      stroke: swatchWatchBrandPalette.pinkSoft,
      strokeWidth: 5,
      strokeLinecap: "round",
      opacity: 0.45,
    },
    {
      kind: "path",
      d: "M70 44L77 80",
      fill: "none",
      stroke: swatchWatchBrandPalette.pinkSoft,
      strokeWidth: 4,
      strokeLinecap: "round",
      opacity: 0.32,
    },
    {
      kind: "path",
      d: "M66 43L73 94M73 94L86 57L99 94M99 94L108 42",
      fill: "none",
      stroke: swatchWatchBrandPalette.pink,
      strokeWidth: 8,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    {
      kind: "line",
      x1: 85,
      y1: 19,
      x2: 111,
      y2: 45,
      stroke: swatchWatchBrandPalette.purple,
      strokeWidth: 8,
      strokeLinecap: "round",
    },
    {
      kind: "path",
      d: "M110 45L117 52L106 56L100 50Z",
      fill: swatchWatchBrandPalette.pink,
      stroke: swatchWatchBrandPalette.white,
      strokeWidth: 2,
      strokeLinejoin: "round",
    },
  ],
};

const swatchSpec: BrandIconSpec = {
  viewBox: "0 0 64 64",
  shapes: [
    {
      kind: "circle",
      cx: 22,
      cy: 24,
      r: 13,
      fill: swatchWatchBrandPalette.pinkSoft,
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 2,
    },
    {
      kind: "circle",
      cx: 36,
      cy: 24,
      r: 13,
      fill: swatchWatchBrandPalette.lilac,
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 2,
    },
    {
      kind: "circle",
      cx: 22,
      cy: 38,
      r: 13,
      fill: swatchWatchBrandPalette.pink,
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 2,
      opacity: 0.85,
    },
    {
      kind: "circle",
      cx: 36,
      cy: 38,
      r: 13,
      fill: swatchWatchBrandPalette.purple,
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 2,
      opacity: 0.85,
    },
    {
      kind: "circle",
      cx: 22,
      cy: 24,
      r: 4,
      fill: swatchWatchBrandPalette.white,
      opacity: 0.7,
    },
  ],
};

const brushSpec: BrandIconSpec = {
  viewBox: "0 0 64 64",
  shapes: [
    {
      kind: "line",
      x1: 17,
      y1: 16,
      x2: 46,
      y2: 45,
      stroke: swatchWatchBrandPalette.purple,
      strokeWidth: 8,
      strokeLinecap: "round",
    },
    {
      kind: "path",
      d: "M44 46L50 52L39 56L33 50Z",
      fill: swatchWatchBrandPalette.pink,
      stroke: swatchWatchBrandPalette.white,
      strokeWidth: 2,
      strokeLinejoin: "round",
    },
    {
      kind: "path",
      d: "M18 14L12 20L8 13L14 8Z",
      fill: swatchWatchBrandPalette.pinkSoft,
      stroke: swatchWatchBrandPalette.purpleDeep,
      strokeWidth: 2,
      strokeLinejoin: "round",
    },
    {
      kind: "path",
      d: "M31 58C31 52 38 49 42 51C46 53 47 58 44 61C41 64 31 63 31 58Z",
      fill: swatchWatchBrandPalette.pink,
      opacity: 0.8,
    },
  ],
};

const appIconSpec: BrandIconSpec = {
  viewBox: "0 0 256 256",
  shapes: [
    {
      kind: "rect",
      x: 12,
      y: 12,
      width: 232,
      height: 232,
      rx: 60,
      fill: swatchWatchBrandPalette.purpleDeep,
    },
    {
      kind: "circle",
      cx: 116,
      cy: 138,
      r: 88,
      fill: swatchWatchBrandPalette.pinkLight,
      opacity: 0.96,
    },
    {
      kind: "circle",
      cx: 164,
      cy: 98,
      r: 44,
      fill: swatchWatchBrandPalette.lilac,
      opacity: 0.5,
    },
    {
      kind: "path",
      d: "M92 86C72 86 58 98 58 112C58 126 67 134 85 138C102 142 112 148 112 161C112 175 100 188 83 188C66 188 53 180 49 164",
      fill: "none",
      stroke: swatchWatchBrandPalette.ink,
      strokeWidth: 15,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    {
      kind: "path",
      d: "M115 110L131 164",
      fill: "none",
      stroke: swatchWatchBrandPalette.pinkSoft,
      strokeWidth: 7,
      strokeLinecap: "round",
      opacity: 0.35,
    },
    {
      kind: "path",
      d: "M129 108L144 160",
      fill: "none",
      stroke: swatchWatchBrandPalette.pinkSoft,
      strokeWidth: 6,
      strokeLinecap: "round",
      opacity: 0.28,
    },
    {
      kind: "path",
      d: "M124 102L138 187M138 187L160 128L181 187M181 187L194 100",
      fill: "none",
      stroke: swatchWatchBrandPalette.pink,
      strokeWidth: 15,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    {
      kind: "line",
      x1: 170,
      y1: 46,
      x2: 212,
      y2: 88,
      stroke: swatchWatchBrandPalette.purple,
      strokeWidth: 13,
      strokeLinecap: "round",
    },
    {
      kind: "path",
      d: "M211 88L224 101L206 108L195 97Z",
      fill: swatchWatchBrandPalette.pink,
      stroke: swatchWatchBrandPalette.white,
      strokeWidth: 3,
      strokeLinejoin: "round",
    },
  ],
};

export const swatchWatchIconSpecs = {
  app: appIconSpec,
  monogram: monogramSpec,
  swatch: swatchSpec,
  brush: brushSpec,
} as const;

export type SwatchWatchIconName = keyof typeof swatchWatchIconSpecs;
