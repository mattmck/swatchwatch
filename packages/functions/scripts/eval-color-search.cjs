#!/usr/bin/env node
/**
 * How often Color Search would say "No match" for a color the catalog has (#1040). Read-only: GET
 * requests to the API named in API_BASE_URL, which has no default.
 *
 *   API_BASE_URL=http://localhost:7071/api API_TOKEN=dev:1 npm run eval:color-search --workspace=swatchwatch-functions
 *   … -- --colors C4113C,E3B23C     # other picked colors than the 17 below
 *   … -- --palette 6B0000,1E3A8A    # each picked color in a palette with these
 *
 * For every picked color it takes the colors of all its harmonies, as the page does, and judges each by
 *   page:  the rule before #1040, the nearest row of one `GET /polishes?nearHex=` page of 120 for the
 *          first 24 of the colors;
 *   route: the rule since, `GET /catalog/nearest-colors`;
 * against the truth: the nearest measured shade of the whole shared catalog, read page by page.
 * "Wrong" is a "No match" where the catalog has a shade within the page's limit.
 *
 * It looks only at shared catalog shades the caller does not own ("Buy"), and prints counts and catalog
 * names, nothing about the caller's own list. Colors the caller owns are therefore not left out, unlike
 * on the page, where "Have" comes first. Needs built shared types (`npm run build:shared`).
 */
const { HARMONY_TYPES, NEAREST_COLORS_MAX, colorDistance, generateHarmonyPalette, hexToOklab, isEstimatedDisplayHex, resolveDisplayHex } =
  require("swatchwatch-shared");
const { requireKnownOptions } = require("./known-options.cjs");

/** `CLOSE_MATCH_MAX_DISTANCE` in apps/web/src/lib/color-search-match.ts, shown as 85%. */
const LIMIT = 0.075;
const PAGE_ROWS = 120;
const PAGE_COLORS = 24;
const COLORS =
  "C4113C,6B0000,E3B23C,1E3A8A,E8B4C8,18C280,6A0DAD,FF7F50,808080,00CED1,F5E6D3,C2185B,2F4F4F,FFD700,7B1E3A,9FD3C7,4B0082";

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["colors", "palette"] });
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);

function parseColors(name, value) {
  const colors = value.split(",").filter(Boolean).map((hex) => `#${hex.trim().replace(/^#/, "").toUpperCase()}`);
  const bad = colors.filter((hex) => !/^#[0-9A-F]{6}$/.test(hex));
  if (bad.length === 0) return colors;
  console.error(`--${name}: not a 6-digit hex color: ${bad.join(", ")}`);
  process.exit(2);
}

const picked = parseColors("colors", option("colors", COLORS));
const others = parseColors("palette", option("palette", ""));

const base = process.env.API_BASE_URL?.trim().replace(/\/+$/, "");
const token = process.env.API_TOKEN?.trim();
if (!base || !token) {
  console.error("Set API_BASE_URL (such as http://localhost:7071/api) and API_TOKEN (dev:1 on a local host). There is no default.");
  process.exit(2);
}

async function get(path) {
  const response = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`GET ${path.split("?")[0]} answered ${response.status}`);
  return response.json();
}

const bare = (hexes) => hexes.map((hex) => hex.slice(1)).join(",");
const unique = (hexes) => [...new Set(hexes.map((hex) => hex.toUpperCase()))];

/** Shared catalog shades with a measured color that the caller could buy, by id. */
async function loadCatalog() {
  const shades = new Map();
  for (let page = 1, seen = 0; ; page++) {
    const { polishes, total } = await get(
      `/polishes?scope=catalog&availability=not-owned&category=color&sortBy=name&sortOrder=asc&pageSize=250&page=${page}`
    );
    for (const polish of polishes) {
      const hex = resolveDisplayHex(polish);
      if (hex && !isEstimatedDisplayHex(polish)) shades.set(polish.id, { ...hexToOklab(hex), label: `${polish.name} by ${polish.brand}`, hex });
    }
    seen += polishes.length;
    if (polishes.length === 0 || seen >= total) return shades;
  }
}

function nearest(hex, shades) {
  const color = hexToOklab(hex);
  let best = { distance: Infinity, label: "nothing" };
  for (const shade of shades) {
    const distance = Math.hypot(shade.L - color.L, shade.a - color.a, shade.b - color.b);
    if (distance < best.distance) best = { distance, label: shade.label, hex: shade.hex };
  }
  return best;
}

async function main() {
  console.log(`API: ${base}`);
  const catalog = await loadCatalog();
  console.log(`Catalog: ${catalog.size} measured shades to buy`);

  const harmonies = HARMONY_TYPES.map(({ value }) => value).filter((value) => value !== "similar");
  const count = { page: { said: 0, wrong: 0 }, route: { said: 0, wrong: 0 } };
  const examples = [];
  let slots = 0;
  for (const color of picked) {
    const seeds = unique([color, ...others]);
    const palettes = seeds.flatMap((seed) => harmonies.map((harmony) => generateHarmonyPalette(seed, harmony)));
    const colors = unique([color, ...others, ...palettes.flat()]);
    const { polishes } = await get(`/polishes?category=color&nearHex=${bare(colors.slice(0, PAGE_COLORS))}&pageSize=${PAGE_ROWS}`);
    const rows = polishes.map((polish) => catalog.get(polish.id)).filter(Boolean);
    const answers = [];
    for (let start = 0; start < colors.length; start += NEAREST_COLORS_MAX) {
      answers.push(...(await get(`/catalog/nearest-colors?hex=${bare(colors.slice(start, start + NEAREST_COLORS_MAX))}`)).colors);
    }
    const byHex = new Map(answers.map((answer) => [answer.hex, answer.nearest?.distance ?? Infinity]));
    for (const answer of answers) {
      if (!answer.nearest) continue;
      const own = colorDistance(answer.nearest.hex, answer.hex);
      if (Math.abs(own - answer.nearest.distance) > 1e-6) throw new Error(`${answer.hex}: the route's distance is not its polish's`);
    }
    // Counted per palette color shown, so a color in two palettes counts twice, as it is read twice.
    for (const hex of palettes.flat().map((slot) => slot.toUpperCase())) {
      slots++;
      const truth = nearest(hex, catalog.values());
      for (const [rule, distance] of [["page", nearest(hex, rows).distance], ["route", byHex.get(hex) ?? Infinity]]) {
        if (distance <= LIMIT) continue;
        count[rule].said++;
        if (truth.distance > LIMIT) continue;
        count[rule].wrong++;
        if (rule === "route" || examples.length < 5) examples.push(`${rule}: ${color} → ${hex}, but ${truth.label} is ${truth.distance.toFixed(3)} away`);
      }
    }
  }
  console.log(`${picked.length} picked colors, ${slots} palette colors, limit ${LIMIT}`);
  console.log(`One page of ${PAGE_ROWS} (before #1040): "No match" ${count.page.said} times, ${count.page.wrong} of them wrong`);
  console.log(`One answer per color (since #1040):  "No match" ${count.route.said} times, ${count.route.wrong} of them wrong`);
  for (const example of examples) console.log(`  ${example}`);
  if (count.route.wrong > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
