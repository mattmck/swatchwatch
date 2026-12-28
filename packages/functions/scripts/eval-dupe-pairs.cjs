#!/usr/bin/env node
/**
 * Draws pairs of catalog colors side by side, to judge by eye what the dupe rule calls close and similar
 * (#1041). Look at them before changing a number of the rule: docs/agents/color.md, section Dupes.
 *
 *   DATABASE_URL=postgresql://…/<database> \
 *   npm run eval:dupe-pairs --workspace=swatchwatch-functions -- --out <folder> [--size 100] [--count 20] [--before]
 *   npm run eval:dupe-pairs --workspace=swatchwatch-functions -- --out <folder> --judged
 *
 * Writes close.png and similar.png: for a random collection of `--size` polishes, `--count` adds of each
 * grade with their best match (`--before`: by the rule before #1041). `--judged` draws the 80 pairs of
 * packages/shared/testdata/dupe-judged-pairs.json instead, one picture for each region with what was judged
 * and what the rule says now, and needs no database. Catalog colors only; the database is only read.
 */
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { dupeColorGrade, dupeDistance, hexToOklab } = require("swatchwatch-shared");
const { requireKnownOptions } = require("./known-options.cjs");
const { bestBefore, bestNow, loadCatalog, sample, seeded } = require("./dupe-eval-catalog.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["out", "size", "count"], flags: ["judged", "before"] });
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const out = option("out", null);
const size = Number(option("size", "100"));
const count = Number(option("count", "20"));
if (!out || ![size, count].every((value) => Number.isInteger(value) && value > 0)) {
  console.error("--out <folder> is needed; --size and --count are whole numbers");
  process.exit(2);
}

const COLUMNS = 4;
const WIDTH = 360;
const HEIGHT = 175;
const escapeXml = (text) => String(text).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** The two colors touch, without a line between them; three lines of text below. */
async function draw(pairs, name) {
  const cells = pairs.map(({ a, b, lines }, i) => {
    const x = (i % COLUMNS) * WIDTH + 8;
    const y = Math.floor(i / COLUMNS) * HEIGHT + 6;
    const text = [`${i + 1}. ${lines[0]}`, ...lines.slice(1)]
      .map((line, n) => `<text x="${x}" y="${y + 126 + n * 15}"${n ? "" : ' font-weight="bold"'}>${escapeXml(line.slice(0, 54))}</text>`)
      .join("");
    return `<rect x="${x}" y="${y}" width="172" height="110" fill="${a}"/><rect x="${x + 172}" y="${y}" width="172" height="110" fill="${b}"/>${text}`;
  });
  const height = Math.max(1, Math.ceil(pairs.length / COLUMNS)) * HEIGHT;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLUMNS * WIDTH}" height="${height}"><rect width="100%" height="100%" fill="#fff"/><g font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#111">${cells.join("")}</g></svg>`;
  const file = path.join(out, name);
  await sharp(Buffer.from(svg)).png().toFile(file);
  console.log(`${file}: ${pairs.length} pairs`);
}

async function drawJudged() {
  const file = path.join(__dirname, "..", "..", "shared", "testdata", "dupe-judged-pairs.json");
  const { pairs } = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const region of new Set(pairs.map((pair) => pair.region))) {
    const drawn = pairs
      .filter((pair) => pair.region === region)
      .map(({ a, b, judged }) => {
        const distance = dupeDistance(hexToOklab(a), hexToOklab(b));
        return { a, b, lines: [`${a} | ${b}`, `judged ${judged}`, `rule: ${dupeColorGrade(distance)} (${distance.toFixed(3)})`] };
      });
    await draw(drawn, `judged-${region}.png`);
  }
}

async function drawTriggered() {
  const { measured, families } = await loadCatalog();
  const best = args.includes("--before") ? bestBefore : bestNow;
  const owned = sample(measured, size, seeded(100 + size));
  const held = new Set(owned.map((shade) => shade.shadeId));
  const found = { high: [], medium: [] };
  const label = (shade) => `${shade.brand} ${shade.name} [${shade.finishes.join(", ") || "?"}]`;
  for (const target of sample(measured, measured.length, seeded(1041))) {
    if (held.has(target.shadeId)) continue;
    const match = best(target, owned, families);
    if (!match || found[match.grade].length >= count) continue;
    const { dupe } = match;
    found[match.grade].push({
      a: target.displayHex,
      b: dupe.displayHex,
      lines: [`${target.displayHex} | ${dupe.displayHex}  ${dupe.distance.toFixed(3)}`, label(target), label(dupe)],
    });
  }
  await draw(found.high, "close.png");
  await draw(found.medium, "similar.png");
}

fs.mkdirSync(out, { recursive: true });
(args.includes("--judged") ? drawJudged() : drawTriggered()).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
