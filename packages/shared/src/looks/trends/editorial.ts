import { days, stop } from "./palette";
import type { TrendSet } from "./types";

/**
 * The seasonal sets, written by hand.
 *
 * How to add next season's sets:
 * 1. Edit the season below, or replace a set, in our own words and with our own colors: never a
 *    palette, a name or a line copied from a brand or a magazine, and no claim about what they say.
 *    "Why now" is about the season, the weather or the occasion.
 * 2. Dates are the northern hemisphere's; the south sees the same set half a year later, so all four
 *    seasons are always needed. End February at 02-29.
 * 3. Three to five sets per season, four to six stops each, `stop(name, lightness, chroma, hue)` in
 *    OKLCH. One look per style; its colors must stand apart (the tests say which do not).
 * 4. Set `reviewedOn` to the day you read every set again, also the ones you kept. When the newest
 *    date is more than four months old, the app stops showing the seasonal sets and `/admin?tab=trends`
 *    says so; holidays and what is computed from the catalog stay.
 * 5. `npm test --workspace=swatchwatch-shared`, then a pull request someone reads.
 */
const reviewedOn = "2026-12-27";

type Season = Omit<TrendSet, "kind" | "source" | "reviewedOn">;
const season = (set: Season): TrendSet => ({ ...set, kind: "season", source: "editorial", reviewedOn });

const WINTER: Season[] = [
  {
    id: "first-frost",
    title: "First frost",
    whyNow: "Short days and frosty mornings make icy pale colors feel at home.",
    window: days("12-01", "01-20"),
    stops: [
      stop("ice blue", 0.9, 0.04, 230),
      stop("frosted silver", 0.8, 0.012, 260),
      stop("snow white", 0.97, 0.005, 250),
      stop("slate blue", 0.5, 0.07, 255),
      stop("midnight blue", 0.28, 0.08, 265),
    ],
    finishes: ["shimmer", "holographic", "metallic"],
    looks: [
      { style: "french", base: 0, accents: [3, 4], topper: 1 },
      { style: "gradient", base: 4, accents: [3, 1] },
      { style: "mix", base: 1, accents: [4, 2] },
    ],
    vibe: { occasion: "formal", mood: "soft" },
  },
  {
    id: "by-the-fire",
    title: "By the fire",
    whyNow: "Cold evenings indoors ask for deep, warm colors.",
    window: days("12-01", "02-29"),
    stops: [
      stop("oxblood", 0.34, 0.11, 20),
      stop("mulled wine", 0.46, 0.15, 5),
      stop("cinnamon", 0.58, 0.11, 50),
      stop("candle gold", 0.8, 0.12, 88),
      stop("dark cocoa", 0.3, 0.045, 45),
    ],
    finishes: ["creme", "metallic"],
    looks: [
      { style: "french", base: 1, accents: [3, 4] },
      { style: "gradient", base: 0, accents: [2, 3] },
      { style: "mix", base: 2, accents: [0, 3] },
    ],
    vibe: { occasion: "date", mood: "bold" },
  },
  {
    id: "evergreen-walk",
    title: "Evergreen walk",
    whyNow: "With the trees bare, the greens that stay are the ones you notice.",
    window: days("12-01", "02-10"),
    stops: [
      stop("pine green", 0.38, 0.07, 160),
      stop("moss green", 0.56, 0.09, 130),
      stop("juniper blue", 0.38, 0.08, 280),
      stop("bark brown", 0.44, 0.05, 55),
      stop("cream", 0.95, 0.025, 90),
    ],
    finishes: ["creme", "matte"],
    looks: [
      { style: "french", base: 4, accents: [0, 1] },
      { style: "gradient", base: 0, accents: [1, 4] },
      { style: "mix", base: 2, accents: [4, 0] },
    ],
    vibe: { occasion: "everyday", mood: "soft" },
  },
  {
    id: "winter-berries",
    title: "Winter berries",
    whyNow: "Late winter is grey, and a berry color is the easiest bright spot.",
    window: days("01-05", "02-29"),
    stops: [
      stop("cranberry red", 0.48, 0.18, 20),
      stop("frosted pink", 0.87, 0.06, 5),
      stop("plum", 0.38, 0.12, 335),
      stop("soft grey", 0.76, 0.01, 270),
      stop("blackberry", 0.25, 0.06, 320),
    ],
    finishes: ["creme", "shimmer"],
    looks: [
      { style: "french", base: 1, accents: [0, 4] },
      { style: "gradient", base: 4, accents: [2, 1] },
      { style: "mix", base: 0, accents: [3, 2] },
    ],
    vibe: { occasion: "work", mood: "bold" },
  },
];

const SPRING: Season[] = [
  {
    id: "first-blossom",
    title: "First blossom",
    whyNow: "The first trees are in flower, and pale pinks look fresh again.",
    window: days("03-01", "04-20"),
    stops: [
      stop("petal pink", 0.88, 0.06, 5),
      stop("blossom white", 0.97, 0.008, 20),
      stop("magnolia pink", 0.7, 0.12, 350),
      stop("new-leaf green", 0.8, 0.11, 125),
      stop("twig brown", 0.5, 0.05, 50),
    ],
    finishes: ["creme", "sheer", "jelly"],
    looks: [
      { style: "french", base: 0, accents: [2, 3] },
      { style: "gradient", base: 2, accents: [0, 3] },
      { style: "mix", base: 1, accents: [2, 4] },
    ],
    vibe: { occasion: "everyday", mood: "soft" },
  },
  {
    id: "clear-water",
    title: "Clear water",
    // Owner decision (#999): whether the app may name Pantone's color of the year. A fact, with our own colors.
    whyNow: "Brighter days suit clear blues. Pantone's Color of the Year 2027 is called Aqua Splash; these aquas are our own.",
    window: days("03-01", "05-31"),
    stops: [
      stop("bright aqua", 0.8, 0.11, 195),
      stop("pool blue", 0.66, 0.13, 235),
      stop("sea glass", 0.9, 0.06, 165),
      stop("deep teal", 0.45, 0.08, 200),
      stop("pale sand", 0.9, 0.035, 80),
    ],
    finishes: ["creme", "jelly", "shimmer"],
    looks: [
      { style: "french", base: 4, accents: [0, 3] },
      { style: "gradient", base: 0, accents: [1, 4] },
      { style: "mix", base: 3, accents: [2, 1] },
    ],
    vibe: { occasion: "party", mood: "playful" },
  },
  {
    id: "spring-rain",
    title: "Spring rain",
    whyNow: "Showery days bring out soft lilacs and cloudy greys.",
    window: days("03-01", "05-10"),
    stops: [
      stop("rain grey", 0.72, 0.02, 250),
      stop("pale lilac", 0.84, 0.08, 310),
      stop("wisteria purple", 0.64, 0.13, 300),
      stop("hyacinth blue", 0.5, 0.15, 275),
      stop("pale sky blue", 0.92, 0.04, 235),
    ],
    finishes: ["creme", "sheer"],
    looks: [
      { style: "french", base: 1, accents: [2, 4] },
      { style: "gradient", base: 3, accents: [2, 1] },
      { style: "mix", base: 0, accents: [3, 4] },
    ],
    vibe: { occasion: "work", mood: "soft" },
  },
  {
    id: "garden-in-bloom",
    title: "Garden in bloom",
    whyNow: "Everything flowers at once, so more than one bright color is fair.",
    window: days("04-15", "05-31"),
    stops: [
      stop("tulip red", 0.6, 0.21, 28),
      stop("buttercup yellow", 0.89, 0.15, 95),
      stop("peony pink", 0.72, 0.16, 0),
      stop("leaf green", 0.6, 0.13, 145),
      stop("apricot", 0.83, 0.09, 65),
    ],
    finishes: ["creme"],
    looks: [
      { style: "french", base: 4, accents: [0, 3] },
      { style: "gradient", base: 2, accents: [4, 1] },
      { style: "mix", base: 0, accents: [1, 2] },
    ],
    vibe: { occasion: "party", mood: "playful" },
  },
];

const SUMMER: Season[] = [
  {
    id: "beach-day",
    title: "Beach day",
    whyNow: "Strong sun flatters clear, bright colors, and toes are on show.",
    window: days("06-01", "08-31"),
    stops: [
      stop("coral", 0.72, 0.16, 35),
      stop("turquoise", 0.74, 0.12, 200),
      stop("sun yellow", 0.9, 0.16, 98),
      stop("white sand", 0.95, 0.02, 85),
      stop("sea blue", 0.52, 0.14, 250),
    ],
    finishes: ["creme", "shimmer"],
    looks: [
      { style: "french", base: 3, accents: [1, 0] },
      { style: "gradient", base: 0, accents: [2, 3] },
      { style: "mix", base: 4, accents: [2, 1] },
    ],
    vibe: { occasion: "party", mood: "playful" },
  },
  {
    id: "sorbet",
    title: "Sorbet",
    whyNow: "On hot days, fruit and ice cream colors are the light option.",
    window: days("06-01", "08-31"),
    stops: [
      stop("raspberry pink", 0.6, 0.2, 5),
      stop("mango orange", 0.8, 0.14, 70),
      stop("lime green", 0.88, 0.15, 120),
      stop("lemon ice", 0.96, 0.06, 100),
      stop("melon pink", 0.8, 0.1, 20),
    ],
    finishes: ["creme", "jelly"],
    looks: [
      { style: "french", base: 3, accents: [0, 2] },
      { style: "gradient", base: 1, accents: [0, 3] },
      { style: "mix", base: 4, accents: [2, 0] },
    ],
    vibe: { occasion: "everyday", mood: "playful" },
  },
  {
    id: "late-sunset",
    title: "Late sunset",
    whyNow: "Long warm evenings, and the colors the sky turns at the end of them.",
    window: days("07-15", "08-31"),
    stops: [
      stop("sunset orange", 0.7, 0.17, 50),
      stop("dusty rose", 0.68, 0.09, 10),
      stop("violet dusk", 0.48, 0.14, 305),
      stop("evening gold", 0.82, 0.12, 85),
      stop("deep plum", 0.33, 0.09, 330),
    ],
    finishes: ["shimmer", "metallic", "creme"],
    looks: [
      { style: "french", base: 1, accents: [0, 4] },
      { style: "gradient", base: 2, accents: [0, 3] },
      { style: "mix", base: 4, accents: [3, 1] },
    ],
    vibe: { occasion: "date", mood: "bold" },
  },
];

const AUTUMN: Season[] = [
  {
    id: "turning-leaves",
    title: "Turning leaves",
    whyNow: "The leaves change color, and nails can too.",
    window: days("09-15", "11-30"),
    stops: [
      stop("rust", 0.54, 0.13, 42),
      stop("mustard yellow", 0.77, 0.13, 85),
      stop("burgundy", 0.36, 0.11, 15),
      stop("olive green", 0.52, 0.08, 115),
      stop("toffee brown", 0.64, 0.09, 65),
    ],
    finishes: ["creme", "shimmer"],
    looks: [
      { style: "french", base: 4, accents: [2, 1] },
      { style: "gradient", base: 2, accents: [0, 1] },
      { style: "mix", base: 3, accents: [1, 0] },
    ],
    vibe: { occasion: "everyday", mood: "bold" },
  },
  {
    id: "soft-knits",
    title: "Soft knits",
    whyNow: "Sweaters are back out, and quiet neutrals go with all of them.",
    window: days("09-01", "11-30"),
    stops: [
      stop("oatmeal", 0.89, 0.025, 80),
      stop("camel", 0.7, 0.08, 70),
      stop("mushroom", 0.6, 0.02, 50),
      stop("charcoal", 0.36, 0.01, 270),
      stop("dusty mauve", 0.64, 0.07, 345),
    ],
    finishes: ["matte", "creme"],
    looks: [
      { style: "french", base: 0, accents: [3, 4] },
      { style: "gradient", base: 1, accents: [2, 0] },
      { style: "mix", base: 4, accents: [0, 3] },
    ],
    vibe: { occasion: "work", mood: "soft" },
  },
  {
    id: "misty-mornings",
    title: "Misty mornings",
    whyNow: "Fog in the morning, copper light by the afternoon.",
    window: days("09-01", "11-15"),
    stops: [
      stop("fog grey", 0.85, 0.01, 240),
      stop("heather purple", 0.62, 0.09, 315),
      stop("deep teal", 0.42, 0.07, 205),
      stop("copper", 0.62, 0.11, 50),
      stop("ink blue", 0.27, 0.06, 265),
    ],
    finishes: ["metallic", "shimmer", "creme"],
    looks: [
      { style: "french", base: 0, accents: [2, 3] },
      { style: "gradient", base: 4, accents: [2, 0] },
      { style: "mix", base: 1, accents: [0, 4] },
    ],
    vibe: { occasion: "formal", mood: "edgy" },
  },
];

export const EDITORIAL_TREND_SETS: readonly TrendSet[] = [...WINTER, ...SPRING, ...SUMMER, ...AUTUMN].map(season);
