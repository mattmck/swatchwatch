/**
 * shadeNameKey() (packages/shared) and Postgres shade_name_key() must give the same key for every
 * name (#552): ingestion compares the generated column `shade.name_key` with keys computed on
 * either side.
 *
 * The second test runs the identity lookups that compare the key (the record lookup's exact
 * identity step, the materialized-shade join and the AI batch target) against seeded rows: the
 * private-shade rule, the order of the rows and the skip on a key collision inside one source.
 *
 * The third test runs the bottle resolver's global candidate query (#582) on seeded rows: a name
 * with the same letters and digits is found first, whatever its trigram score.
 *
 * Needs a migrated Postgres, read from DATABASE_URL, else PG* from the environment, else
 * local.settings.json (the database of the local Functions host). The first test is one SELECT
 * over unnest(); the others seed a throwaway brand inside a transaction they roll back. No row is
 * left behind. Skips when the database cannot be reached, unless E2E_REQUIRE_HOST=true (CI's
 * "API E2E" job), where that fails instead.
 *
 * Run: node --test tests/shade-name-key.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SHADE_NAME_KEY_EXAMPLES, SHADE_NAME_KEY_PAIRS, shadeNameKey } = require("swatchwatch-shared");
const {
  aiBatchIdentityTargetSql,
  findExistingShadeForRecord,
  joinMaterializedShadeSql,
  vendorCodeKeySql,
} = require("../dist/lib/ingestion-repo");
const { loadBottleGlobalCandidates } = require("../dist/lib/bottle-resolver");
const { recordVendorCodeKey } = require("../dist/lib/same-name-candidates");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

function pgConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 };
  let values = {};
  try {
    values = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    values = {};
  }
  const pick = (key) => process.env[key] || values[key] || undefined;
  return {
    host: pick("PGHOST"),
    port: pick("PGPORT") ? Number(pick("PGPORT")) : undefined,
    database: pick("PGDATABASE"),
    user: pick("PGUSER"),
    password: pick("PGPASSWORD"),
    connectionTimeoutMillis: 5000,
  };
}

/**
 * Every code point of the blocks names are written in (long-stable Unicode ranges, so a newer
 * Unicode version in Node or Postgres cannot change the answer): Latin, combining marks, Greek,
 * Cyrillic, punctuation, super/subscripts, letterlike symbols, number forms, enclosed
 * alphanumerics, CJK punctuation, Latin ligatures and full-width forms.
 */
const SWEEP_RANGES = [
  [0x0020, 0x024f],
  [0x0300, 0x036f],
  [0x0370, 0x03ff],
  [0x0400, 0x04ff],
  [0x2000, 0x206f],
  [0x2070, 0x209f],
  [0x2100, 0x214f],
  [0x2150, 0x218f],
  [0x2460, 0x24ff],
  [0x3000, 0x303f],
  [0xfb00, 0xfb06],
  [0xff00, 0xffef],
];

function sweepNames() {
  const names = [];
  for (const [from, to] of SWEEP_RANGES) {
    for (let cp = from; cp <= to; cp += 1) {
      const ch = String.fromCodePoint(cp);
      // Alone (the keep-everything form), inside a name, doubled around a space, and between two
      // digits (a number separator), alone and in a name.
      names.push(ch, `A${ch}b 1`, `${ch} ${ch}`, `1${ch}5`, `No 1${ch}5${ch}`);
    }
  }
  return names;
}

test("Postgres shade_name_key() equals shadeNameKey() for the examples and a code point sweep", async (t) => {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch (error) {
    skipOrFail(t, `the pg module is not available (${error.message})`);
    return;
  }
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    skipOrFail(t, `cannot reach Postgres (${error.message}); set DATABASE_URL or PG*`);
    return;
  }
  try {
    const names = [
      ...SHADE_NAME_KEY_EXAMPLES.map(([name]) => name),
      ...SHADE_NAME_KEY_PAIRS.flatMap(([a, b]) => [a, b]),
      ...sweepNames(),
    ];
    const { rows } = await db.query(
      "SELECT n.ord::int AS ord, shade_name_key(n.name) AS key FROM unnest($1::text[]) WITH ORDINALITY AS n(name, ord) ORDER BY n.ord",
      [names]
    );
    assert.equal(rows.length, names.length);

    // The examples carry their expected key, so both sides are checked against the table too.
    SHADE_NAME_KEY_EXAMPLES.forEach(([name, key], index) => {
      assert.equal(rows[index].key, key, `SQL key of ${JSON.stringify(name)}`);
      assert.equal(shadeNameKey(name), key, `TypeScript key of ${JSON.stringify(name)}`);
    });

    const mismatches = [];
    rows.forEach((row, index) => {
      const expected = shadeNameKey(names[index]);
      if (row.key !== expected) {
        mismatches.push({
          name: names[index],
          codePoints: [...names[index]].map((ch) => ch.codePointAt(0).toString(16)),
          sql: row.key,
          typescript: expected,
        });
      }
    });
    assert.deepEqual(mismatches.slice(0, 10), [], `${mismatches.length} names differ`);

    // The generated column is the function applied to the stored name.
    const stored = await db.query(
      "SELECT count(*)::int AS n FROM shade WHERE name_key IS DISTINCT FROM shade_name_key(shade_name_canonical)"
    );
    assert.equal(stored.rows[0].n, 0);
  } finally {
    await db.end().catch(() => {});
  }
});

test("the identity lookups by name key: private shades, row order and key collisions (Postgres)", async (t) => {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch (error) {
    skipOrFail(t, `the pg module is not available (${error.message})`);
    return;
  }
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    skipOrFail(t, `cannot reach Postgres (${error.message}); set DATABASE_URL or PG*`);
    return;
  }
  try {
    await db.query("BEGIN");
    const tag = `a1-552-key-${process.pid}-${Date.now()}`;
    const id = async (sql, params) => Number((await db.query(sql, params)).rows[0].id);
    const brandName = `Qzzv ${tag}`;
    const brandId = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [brandName]);
    const source = (name, metadata) =>
      id(`INSERT INTO data_source (name, source_type, enabled, metadata) VALUES ($1, 'api', false, $2::jsonb) RETURNING data_source_id AS id`, [
        `${name} ${tag}`,
        JSON.stringify(metadata),
      ]);
    const store = await source("Store", {});
    const otherStore = await source("Other", { kind: "retailer" });
    const shade = (name, status = "active") =>
      id(
        `INSERT INTO shade (brand_id, shade_name_canonical, status, catalog_authority) VALUES ($1, $2, $3, 'brand_store') RETURNING shade_id AS id`,
        [brandId, name, status]
      );
    const product = (dataSourceId, externalId, normalized = {}, missing = false) =>
      id(
        `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json, missing_since)
         VALUES ($1, $2, '{}'::jsonb, $3::jsonb, ${missing ? "now()" : "NULL"})
         RETURNING external_product_id AS id`,
        [dataSourceId, `${tag}-${externalId}`, JSON.stringify(normalized)]
      );
    const link = (shadeId, externalProductId) =>
      db.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [shadeId, externalProductId]);
    const alias = (shadeId, text) => db.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, $2)`, [shadeId, text]);
    const lookup = (name, externalId, extra = {}) =>
      findExistingShadeForRecord(db, {
        kind: "brand",
        dataSourceId: store,
        externalId: `${tag}-${externalId}`,
        brandId,
        name,
        finish: null,
        collection: null,
        finishes: [],
        ...extra,
      });

    // --- A key collision inside one source ------------------------------------------------------
    // "Daydream" is listed by the store; its "Day Dream" is another product whose name has the key.
    const daydream = await shade("Daydream");
    await link(daydream, await product(store, "daydream"));
    assert.deepEqual(await lookup("Day Dream", "day-dream"), {
      outcome: "ambiguous",
      candidateShadeIds: [daydream],
      reason: "name_key_collision",
    });
    // The store's own spelling, and the listed product itself, are found as before.
    assert.deepEqual(await lookup("DAYDREAM", "daydream-relisted"), { outcome: "found", shadeId: daydream, via: "identity" });
    assert.deepEqual(await lookup("Day Dream", "daydream"), { outcome: "found", shadeId: daydream, via: "listing" });
    // The same check for a match by the raw title under another spelling.
    const sniffRaw = await shade("Moonbeam PPU");
    await link(sniffRaw, await product(store, "moonbeam"));
    assert.deepEqual(await lookup("Moon Beam", "moon-beam", { rawTitle: "Moon Beam PPU" }), {
      outcome: "ambiguous",
      candidateShadeIds: [sniffRaw],
      reason: "name_key_collision",
    });
    // The record's own spelling, case aside, comes before an older shade under another spelling.
    const starDust = await shade("Star Dust");
    await link(starDust, await product(store, "star-dust"));
    const stardust = await shade("Stardust");
    assert.deepEqual(await lookup("STARDUST", "stardust"), { outcome: "found", shadeId: stardust, via: "identity" });
    // Another spelling is adopted when the shade's listing of this source is gone, or is another source's.
    const afterglow = await shade("After Glow!");
    await link(afterglow, await product(store, "afterglow-old", {}, true));
    await link(afterglow, await product(otherStore, "afterglow-retailer"));
    assert.deepEqual(await lookup("After Glow", "afterglow-new"), { outcome: "found", shadeId: afterglow, via: "identity" });

    // --- The brand store's own SKU is the shade's code for a retailer listing (#552) --------------
    const leather = await shade("Liquid Leather");
    await alias(leather, "70576");
    await link(leather, await product(store, "leather", { variants: [{ sku: "41031" }, { sku: null }, "x"] }));
    await link(leather, await product(otherStore, "leather-old", { variants: [{ sku: "55555" }] }));
    const retail = (vendorCode) =>
      lookup("Liquid Leather", `leather-${vendorCode}`, { kind: "adopt", dataSourceId: otherStore, vendorCode });
    assert.deepEqual(await retail("41031"), { outcome: "found", shadeId: leather, via: "candidate" });
    // A retailer's variant SKU, or any other code, is no match.
    for (const code of ["55555", "41032"]) {
      assert.deepEqual(await retail(code), { outcome: "create", candidateShadeIds: [leather], keptApartShadeIds: [leather] });
    }

    // --- A user's private shade is matched by its own spelling only -----------------------------
    const secret = await shade("Secret Garden", "user_submitted");
    assert.deepEqual(await lookup("secret garden", "secret-1"), { outcome: "found", shadeId: secret, via: "identity" });
    assert.deepEqual(await lookup("Secret-Garden!", "secret-2"), { outcome: "create", candidateShadeIds: [] });
    // A catalog row comes before a private one, though the private one has the record's spelling
    // and the higher id.
    const gemCatalog = await shade("Hidden Gem!");
    const gemPrivate = await shade("Hidden Gem", "user_submitted");
    assert.ok(gemPrivate > gemCatalog);
    assert.deepEqual(await lookup("Hidden Gem", "gem-1"), { outcome: "found", shadeId: gemCatalog, via: "identity" });

    // --- The same rule and order in the materialized-shade join ----------------------------------
    const joined = async (names) => {
      const result = await db.query(
        `WITH input AS (
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
             AS t(external_id, brand_name, shade_name, finish, collection)
         )
         SELECT input.shade_name AS name, sh.shade_id::text AS "shadeId"
         FROM input
         ${joinMaterializedShadeSql("$6")}
         ORDER BY input.external_id`,
        [
          names.map((_, index) => `${tag}-join-${index}`),
          names.map(() => brandName),
          names,
          names.map(() => null),
          names.map(() => null),
          store,
        ]
      );
      return Object.fromEntries(result.rows.map((row) => [row.name, Number(row.shadeId)]));
    };
    assert.deepEqual(await joined(["SECRET GARDEN", "Secret-Garden!", "Hidden Gem", "hidden  gem", "Daydream"]), {
      "SECRET GARDEN": secret,
      // "Secret-Garden!" resolves nothing: the private shade is not reached by the key.
      "Hidden Gem": gemCatalog,
      "hidden  gem": gemCatalog,
      Daydream: daydream,
    });

    // --- And in the AI batch's identity target ---------------------------------------------------
    const target = async (externalId, name, vendorCode) => {
      await product(store, externalId, { brand: brandName, name, vendorCode });
      const result = await db.query(`WITH ${aiBatchIdentityTargetSql(false)} SELECT shade_id::text AS "shadeId" FROM target`, [
        store,
        `${tag}-${externalId}`,
      ]);
      return result.rows.map((row) => Number(row.shadeId));
    };
    assert.deepEqual(await target("ai-secret-own", "Secret garden"), [secret]);
    assert.deepEqual(await target("ai-secret-key", "Secret-Garden!"), []);
    assert.deepEqual(await target("ai-gem", "Hidden Gem"), [gemCatalog], "the catalog row, not the newer private one");
    // The record lookup's vendor-code rule: another spelling is not taken across differing codes.
    const codes = [
      "A&B1", "AB1", "#Zp1300", " NL-N25 ", "S86\u2122", "S86(TM)", "12(r)", "X(c)9", "D\u00e9j\u00e02", "MC\u00b2", "O'7", "\uff21\uff11", "&", "",
    ];
    const sqlCodes = await db.query(`SELECT code, ${vendorCodeKeySql("code")} AS key FROM unnest($1::text[]) AS t(code)`, [codes]);
    for (const { code, key } of sqlCodes.rows) assert.equal(key, recordVendorCodeKey(code) ?? "", JSON.stringify(code));
    const apple = await shade("Big Apple Red");
    await alias(apple, "NLN25");
    await alias(apple, "Apple");
    assert.deepEqual(await target("ai-apple-other", "Big Apple Red!", "ISLN25"), []);
    assert.deepEqual(await target("ai-apple-same", "Big Apple Red!", "#nln25"), [apple]);
    assert.deepEqual(await target("ai-apple-own", "BIG APPLE RED", "ISLN25"), [apple], "its own spelling");
    assert.deepEqual(await target("ai-apple-none", "Big Apple Red!"), [apple], "no code on the record");
    const cherry = await shade("Cherry");
    for (const text of ["ROUGE", "401"]) await alias(cherry, text);
    assert.deepEqual(await target("ai-cherry-letters", "Cherry!", "ROUGE"), [cherry]);
    assert.deepEqual(await target("ai-cherry-short", "Cherry!", "402"), []);
    const formula = await shade("E = mc\u00b2");
    await alias(formula, "E=mc^2");
    assert.deepEqual(await target("ai-formula", "E=MC^2", "ST9"), [formula], "an alias that respells the name is no code");
    // Among a product's own listings only (several listings).
    const gemListed = await product(store, "ai-gem-listed", { brand: brandName, name: "Hidden Gem" });
    await link(afterglow, gemListed);
    const restricted = await db.query(`WITH ${aiBatchIdentityTargetSql(true)} SELECT shade_id FROM target`, [
      store,
      `${tag}-ai-gem-listed`,
    ]);
    assert.equal(restricted.rowCount, 0);
  } finally {
    await db.query("ROLLBACK").catch(() => {});
    await db.end().catch(() => {});
  }
});

test("the bottle resolver's global candidates: same letters first, past the trigram gate and limit (Postgres)", async (t) => {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch (error) {
    skipOrFail(t, `the pg module is not available (${error.message})`);
    return;
  }
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    skipOrFail(t, `cannot reach Postgres (${error.message}); set DATABASE_URL or PG*`);
    return;
  }
  try {
    await db.query("BEGIN");
    const brand = await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [
      `Qzzv 582-global-${process.pid}-${Date.now()}`,
    ]);
    const shade = async (name) =>
      Number(
        (
          await db.query(`INSERT INTO shade (brand_id, shade_name_canonical, status) VALUES ($1, $2, 'active') RETURNING shade_id AS id`, [
            brand.rows[0].id,
            name,
          ])
        ).rows[0].id
      );
    const spelled = await shade("Qzzvory");
    await db.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, 'Qzzv Night')`, [spelled]);
    // Twelve names that score higher on trigrams with the spaced text than the shade it spells.
    for (let i = 0; i < 12; i += 1) await shade(`Q Z Z V O ${i}`);
    const kanji = await shade("\u685c");
    const load = (shadeName) => loadBottleGlobalCandidates({ shadeName, surfaces: {}, skippedSurfaces: [] }, 0, db);

    const spaced = await load("Q Z Z V O R Y");
    assert.equal(spaced.length, 10);
    assert.equal(spaced[0].shadeId, spelled);
    assert.ok(spaced[0].confidence < 0.2, `trigram ${spaced[0].confidence} is under the gate`);
    assert.deepEqual(spaced[0].aliases, ["Qzzv Night"]);
    // A text without Latin letters or digits does not equal every name without them.
    assert.ok(!(await load("\u6708")).some((candidate) => candidate.shadeId === kanji));
  } finally {
    await db.query("ROLLBACK").catch(() => {});
    await db.end().catch(() => {});
  }
});
