import { days, stop } from "./palette";
import type { TrendSet } from "./types";

/**
 * Holidays: the same dates in both hemispheres, and the same every year, so these do not go stale.
 * Written in our own words and colors, like the seasons (`editorial.ts` says how).
 */
type Holiday = Omit<TrendSet, "kind" | "source" | "reviewedOn">;
const holiday = (set: Holiday): TrendSet => ({ ...set, kind: "holiday", source: "editorial", reviewedOn: "2026-12-27" });

const HOLIDAYS: Holiday[] = [
  {
    id: "valentines",
    title: "Valentine's Day",
    whyNow: "February 14 is close, for a date, a friend or just yourself.",
    window: days("01-25", "02-14"),
    stops: [
      stop("true red", 0.52, 0.2, 25),
      stop("hot pink", 0.63, 0.22, 0),
      stop("blush", 0.89, 0.05, 10),
      stop("dark cherry", 0.35, 0.12, 15),
      stop("soft white", 0.97, 0.01, 60),
    ],
    finishes: ["creme", "shimmer"],
    looks: [
      { style: "french", base: 2, accents: [0, 1] },
      { style: "gradient", base: 3, accents: [0, 2] },
      { style: "mix", base: 1, accents: [4, 3], topper: 2 },
    ],
    vibe: { occasion: "date", mood: "playful" },
  },
  {
    id: "halloween",
    title: "Halloween",
    whyNow: "October 31 is coming, the one night nothing is too much.",
    window: days("10-10", "10-31"),
    stops: [
      stop("black", 0.18, 0.005, 280),
      stop("pumpkin orange", 0.7, 0.17, 55),
      stop("witchy purple", 0.44, 0.17, 300),
      stop("slime green", 0.82, 0.19, 128),
      stop("bone white", 0.94, 0.02, 90),
    ],
    finishes: ["creme", "glitter"],
    looks: [
      { style: "french", base: 0, accents: [1, 4] },
      { style: "gradient", base: 2, accents: [1, 3] },
      { style: "mix", base: 4, accents: [0, 3], topper: 3 },
    ],
    vibe: { occasion: "party", mood: "edgy" },
  },
  {
    id: "december-holidays",
    title: "December holidays",
    whyNow: "Dinners, lights and presents: red, green and gold have their weeks.",
    window: days("12-01", "12-26"),
    stops: [
      stop("ribbon red", 0.5, 0.19, 27),
      stop("fir green", 0.4, 0.09, 155),
      stop("tinsel gold", 0.8, 0.12, 90),
      stop("candle white", 0.96, 0.02, 90),
      stop("night blue", 0.3, 0.09, 265),
    ],
    finishes: ["creme", "metallic", "glitter"],
    looks: [
      { style: "french", base: 3, accents: [0, 1] },
      { style: "gradient", base: 1, accents: [2, 3] },
      { style: "mix", base: 0, accents: [2, 4], topper: 2 },
    ],
    vibe: { occasion: "party", mood: "bold" },
  },
  {
    id: "new-year",
    title: "New Year's Eve",
    whyNow: "The last night of the year is made for shine.",
    window: days("12-26", "01-02"),
    stops: [
      stop("champagne", 0.87, 0.05, 85),
      stop("silver", 0.78, 0.008, 260),
      stop("midnight black", 0.2, 0.02, 270),
      stop("sapphire blue", 0.42, 0.15, 265),
      stop("rose gold", 0.7, 0.08, 35),
    ],
    finishes: ["glitter", "metallic", "holographic", "shimmer"],
    looks: [
      { style: "french", base: 0, accents: [2, 4], topper: 1 },
      { style: "gradient", base: 2, accents: [3, 1] },
      { style: "mix", base: 3, accents: [1, 0], topper: 0 },
    ],
    vibe: { occasion: "party", mood: "bold" },
  },
];

export const HOLIDAY_TREND_SETS: readonly TrendSet[] = HOLIDAYS.map(holiday);
