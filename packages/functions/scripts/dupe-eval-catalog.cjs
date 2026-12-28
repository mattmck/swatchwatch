/**
 * What the two scripts about the dupe rule share (eval-dupe-rates.cjs, eval-dupe-pairs.cjs): the catalog's
 * colors, read only, and random collections of them that come out the same every time. They read brands,
 * shades and finish types, and never whose polishes they are.
 */
const { Client } = require("pg");
const {
  buildFinishFamilyMap,
  findDupes,
  finishCompatibility,
  oklabDistance,
  prepareDupeCandidates,
} = require("swatchwatch-shared");

const SHADES_SQL = `
  SELECT s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name,
         s.vendor_hex AS "vendorHex", s.detected_hex AS "detectedHex", s.name_hex AS "nameHex",
         s.hex_agreement::float8 AS "hexAgreement", COALESCE(NULLIF(s.finish, ''), s.finishes[1], '') AS finish,
         s.finishes, s.product_category AS "productCategory"
  FROM shade s JOIN brand b ON b.brand_id = s.brand_id
  WHERE s.status = 'active' AND s.product_category = 'color'
  ORDER BY s.shade_id`;

/** Stops without DATABASE_URL: a default would be whatever database happens to be there. */
async function loadCatalog() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("Set DATABASE_URL to the database whose catalog to read. It is only read.");
    process.exit(2);
  }
  const client = new Client({ connectionString, options: "-c default_transaction_read_only=on" });
  await client.connect();
  try {
    console.log(`Database ${client.database}, read only.`);
    const { rows } = await client.query(SHADES_SQL);
    const types = await client.query(`SELECT name, family FROM finish_type`);
    const shades = prepareDupeCandidates(rows);
    return {
      /** Every color shade, with or without a hex. */
      ids: rows.map((row) => row.shadeId),
      /** Those with a measured hex; one guessed from the name is never compared. */
      measured: shades.filter((shade) => shade.displayHexSource !== "name"),
      families: buildFinishFamilyMap(types.rows),
    };
  } finally {
    await client.end();
  }
}

/** The same numbers for the same seed (mulberry32). */
function seeded(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sample(list, count, random) {
  const copy = list.slice();
  const size = Math.min(count, copy.length);
  for (let i = 0; i < size; i++) {
    const j = i + Math.floor(random() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, size);
}

/** The best match of `target` in a collection by the rule of today: `{ grade, dupe }` or null. */
function bestNow(target, owned, families) {
  const [dupe] = findDupes(target, owned, { finishFamilies: families }).dupes;
  return dupe ? { grade: dupe.grade, dupe } : null;
}

/**
 * By the rule before #1041: plain OKLAB distance up to 0.05 and 0.10, a step down for a finish of another
 * family; the best by grade, then by finish, then by distance. Both grades stopped an add.
 */
function bestBefore(target, owned, families) {
  const FINISH_RANK = { same: 0, compatible: 1, unknown: 2, different: 3 };
  let best = null;
  for (const shade of owned) {
    if (shade.shadeId === target.shadeId) continue;
    const distance = oklabDistance(target.lab, shade.lab);
    if (distance > 0.1) continue;
    const finish = finishCompatibility(target.finishes, shade.finishes, families);
    const grade = distance <= 0.05 ? (finish === "different" ? "medium" : "high") : finish === "different" ? null : "medium";
    if (!grade) continue;
    const order = [grade === "high" ? 0 : 1, FINISH_RANK[finish], distance];
    const difference = best ? order.map((value, i) => value - best.order[i]).find((value) => value !== 0) : -1;
    if (difference < 0) best = { grade, dupe: { ...shade, distance }, order };
  }
  return best;
}

module.exports = { bestBefore, bestNow, loadCatalog, sample, seeded };
