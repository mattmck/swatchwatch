#!/usr/bin/env node
/**
 * How often the dupe rule asks before an add (#1041): for collections drawn at random from the catalog, the
 * share of the shades they do not hold that stop the user, and that are only called similar. Beside it the
 * rule before #1041. The numbers of docs/agents/color.md, section Dupes, are this script's.
 *
 *   DATABASE_URL=postgresql://…/<database> \
 *   npm run eval:dupe-rates --workspace=swatchwatch-functions -- [--sizes 23,100,700] [--draws 5]
 *
 * Reads the catalog's colors only, never writes, and refuses to run without DATABASE_URL. The npm
 * script builds the shared package first: it measures the built rule.
 */
const { requireKnownOptions } = require("./known-options.cjs");
const { bestBefore, bestNow, loadCatalog, sample, seeded } = require("./dupe-eval-catalog.cjs");

const args = process.argv.slice(2);
requireKnownOptions(args, { values: ["sizes", "draws"], flags: [] });
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const sizes = option("sizes", "23,100,700").split(",").map(Number);
const draws = Number(option("draws", "5"));
if (![...sizes, draws].every((value) => Number.isInteger(value) && value > 0)) {
  console.error("--sizes and --draws need whole numbers, such as --sizes 23,700 --draws 3");
  process.exit(2);
}

const percent = (part, whole) => `${Math.round((100 * part) / whole)}%`.padStart(5);

async function main() {
  const { ids, measured, families } = await loadCatalog();
  const hexes = new Set(measured.map((shade) => shade.displayHex)).size;
  console.log(`${ids.length} color shades, ${measured.length} with a measured hex, ${hexes} different hexes.`);
  console.log(`${draws} random collections of each size.\n`);
  console.log("Of the measured shades the user does not own:");
  console.log("owned | before: asks | now: asks | now: similar only | asks, both finishes known");
  for (const size of sizes) {
    const count = { all: 0, before: 0, stop: 0, similar: 0, known: 0 };
    for (let draw = 1; draw <= draws; draw++) {
      const owned = sample(measured, size, seeded(draw * 100 + size));
      const held = new Set(owned.map((shade) => shade.shadeId));
      for (const target of measured) {
        if (held.has(target.shadeId)) continue;
        count.all += 1;
        if (bestBefore(target, owned, families)) count.before += 1;
        const best = bestNow(target, owned, families);
        if (best?.grade === "high") count.stop += 1;
        else if (best) count.similar += 1;
        // A close dupe whose finish is not known sorts behind every one that is.
        if (best?.grade === "high" && best.dupe.finishCompatibility !== "unknown") count.known += 1;
      }
    }
    const { all } = count;
    console.log(
      `${String(size).padStart(5)} | ${percent(count.before, all).padStart(12)} | ${percent(count.stop, all).padStart(9)} | ` +
        `${percent(count.similar, all).padStart(17)} | ${percent(count.known, all).padStart(10)}`
    );
  }

  console.log("\nOf all color shades, with or without a hex, for collections drawn from all of them:");
  console.log("owned | before: asks | now: asks | now: similar only");
  const byId = new Map(measured.map((shade) => [shade.shadeId, shade]));
  for (const size of sizes) {
    const count = { all: 0, before: 0, stop: 0, similar: 0 };
    for (let draw = 1; draw <= draws; draw++) {
      const held = new Set(sample(ids, size, seeded(draw * 100 + size)));
      const owned = [...held].flatMap((id) => byId.get(id) ?? []);
      for (const id of ids) {
        if (held.has(id)) continue;
        count.all += 1;
        const target = byId.get(id);
        if (!target) continue;
        if (bestBefore(target, owned, families)) count.before += 1;
        const best = bestNow(target, owned, families);
        if (best?.grade === "high") count.stop += 1;
        else if (best) count.similar += 1;
      }
    }
    const { all } = count;
    console.log(
      `${String(size).padStart(5)} | ${percent(count.before, all).padStart(12)} | ${percent(count.stop, all).padStart(9)} | ${percent(count.similar, all).padStart(17)}`
    );
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
