/**
 * Brand resolution for the bottle flow: the typed brand hint (and later a brand read from a
 * frame) is matched against brand.name_canonical and brand_alias.alias with pg_trgm. Runs
 * without a database: lib/brand-resolve takes the query function as an argument.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  BRAND_MATCH_MIN_SIMILARITY,
  BRAND_SHADE_NAMES_CAP,
  RESOLVE_BRAND_SQL,
  RESOLVE_BRAND_HINT_SQL,
  SELECT_BRAND_SHADE_NAMES_SQL,
  RESOLVE_BRAND_PREFIX_SQL,
  SELECT_CATALOG_BRAND_NAMES_SQL,
  CATALOG_BRAND_NAMES_CAP,
  resolveBrandFromText,
  brandCoreName,
  stripReaderNotes,
  listBrandShadeNames,
  listCatalogBrandNames,
  toBrandRef,
  toBrandHintEcho,
} = require("../dist/lib/brand-resolve");

const USER = 77;

function fakeDb(rows) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: typeof rows === "function" ? rows(sql, params) : rows, rowCount: 0 };
    },
  };
}

describe("lib/brand-resolve — resolveBrandFromText", () => {
  it("constants", () => {
    assert.equal(BRAND_MATCH_MIN_SIMILARITY, 0.6);
    assert.equal(BRAND_SHADE_NAMES_CAP, 400);
  });

  it("blank text returns null without a query", async () => {
    const db = fakeDb([]);
    assert.equal(await resolveBrandFromText("  ", USER, db), null);
    assert.equal(db.calls.length, 0);
  });

  // Realistic scores: similarity('Loud', 'Loud Lacquer') = 5/12 ≈ 0.42 (trigrams counted by
  // hand; the dev database was not running), word_similarity('Loud', 'Loud Lacquer') = 1.0. So a
  // short typed hint only resolves in hint mode; the read mode needs most of the name.
  it("maps the best row to a numeric brand id (read mode by default)", async () => {
    const db = fakeDb([{ brandId: "3", name: "Loud Lacquer", score: 0.75 }]);
    assert.deepEqual(await resolveBrandFromText("Loud Lacquar", USER, db), { brandId: 3, name: "Loud Lacquer", score: 0.75 });
    assert.deepEqual(db.calls[0].params, ["Loud Lacquar", USER]);
    assert.equal(db.calls[0].sql, RESOLVE_BRAND_SQL);
  });

  it("trims the text it searches with", async () => {
    const db = fakeDb([{ brandId: "3", name: "Loud Lacquer", score: 0.75 }]);
    await resolveBrandFromText("  Loud Lacquar ", USER, db);
    assert.deepEqual(db.calls[0].params, ["Loud Lacquar", USER]);
  });

  it("hint mode runs the word-similarity SQL with the trimmed text", async () => {
    const db = fakeDb([{ brandId: "3", name: "Loud Lacquer", score: 1 }]);
    assert.deepEqual(await resolveBrandFromText("  Loud ", USER, db, { mode: "hint" }), { brandId: 3, name: "Loud Lacquer", score: 1 });
    assert.equal(db.calls[0].sql, RESOLVE_BRAND_HINT_SQL);
    assert.deepEqual(db.calls[0].params, ["Loud", USER]);
  });

  it("the hint SQL scores word similarity and a name prefix, and ranks deterministically", () => {
    assert.match(RESOLVE_BRAND_HINT_SQL, /word_similarity\(\$1::text, b\.name_canonical\)/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /MAX\(word_similarity\(\$1::text, ba\.alias\)\)/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /CASE WHEN starts_with\(lower\(b\.name_canonical\), lower\(\$1::text\)\) THEN 1/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /\$1::text <% b\.name_canonical/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /\$1::text <% ba\.alias/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /OR starts_with\(lower\(b\.name_canonical\), lower\(\$1::text\)\)/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /WHERE r\.score >= 0\.6/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /ORDER BY r\.score DESC, length\(r\.name\) ASC, r\.brand_id ASC/);
    assert.match(RESOLVE_BRAND_HINT_SQL, /LIMIT 1/);
    assert.doesNotMatch(RESOLVE_BRAND_HINT_SQL, /LIKE/, "user text is never a LIKE pattern");
  });

  it("a score under the minimum is no match", async () => {
    const db = fakeDb([{ brandId: "3", name: "Loud Lacquer", score: 0.42 }]);
    assert.equal(await resolveBrandFromText("Loud", USER, db), null);
  });

  it("no row is no match", async () => {
    assert.equal(await resolveBrandFromText("Loud", USER, fakeDb([])), null);
  });

  it("the SQL scores names and aliases with pg_trgm and ranks deterministically", () => {
    assert.match(RESOLVE_BRAND_SQL, /brand_alias/);
    assert.match(RESOLVE_BRAND_SQL, /similarity\(/);
    assert.match(RESOLVE_BRAND_SQL, / % \$1/);
    assert.match(RESOLVE_BRAND_SQL, /ORDER BY (r\.)?score DESC, (r\.)?brand_id/);
    assert.match(RESOLVE_BRAND_SQL, /LIMIT 1/);
  });
});

describe("lib/brand-resolve — only brands the caller may see", () => {
  const visible = (param) =>
    `EXISTS ( SELECT 1 FROM shade vs WHERE vs.brand_id = b.brand_id AND vs.merged_into_shade_id IS NULL AND (vs.status = 'active' OR (vs.status = 'user_submitted' AND vs.created_by_user_id = ${param})) )`;
  const flat = (sql) => sql.replace(/\s+/g, " ");

  it("every lookup asks for a live catalog shade or the caller's own private one, whichever way the text matched", () => {
    const { BRAND_SPELLINGS_SQL } = require("../dist/lib/weak-brand");
    // `(… OR …) AND visible`: without the brackets the first alternative would escape the filter.
    assert.match(flat(RESOLVE_BRAND_SQL), /WHERE \(b\.name_canonical % \$1 OR EXISTS \(.*?\)\) AND EXISTS \( SELECT 1 FROM shade vs/);
    assert.match(flat(RESOLVE_BRAND_HINT_SQL), /WHERE \(\$1::text <% b\.name_canonical OR .*? lower\(\$1::text\)\)\) AND EXISTS \( SELECT 1 FROM shade vs/);
    for (const sql of [RESOLVE_BRAND_SQL, RESOLVE_BRAND_HINT_SQL, RESOLVE_BRAND_PREFIX_SQL]) assert.ok(flat(sql).includes(`AND ${visible("$2")}`));
    assert.ok(flat(BRAND_SPELLINGS_SQL).includes(`AND ${visible("$1")}`));
  });

  it("binds the caller in both modes and the fallback", async () => {
    const db = fakeDb([]);
    await resolveBrandFromText("kbs", USER, db);
    await resolveBrandFromText("kbs", USER, db, { mode: "hint" });
    assert.deepEqual(db.calls.map((call) => call.params), [["kbs", USER], ["kbs", USER], ["kbs", USER]]);
  });
});

describe("lib/brand-resolve — read mode: unique prefix fallback", () => {
  // Trigram finds nothing for a short read ("kbs" vs "KBShimmer"); the prefix query then lists
  // the brands whose name or alias, letters and digits only, starts with the read.
  const byQuery = (prefixRows) => (sql) => (sql === RESOLVE_BRAND_PREFIX_SQL ? prefixRows : []);

  it("a read that starts exactly one brand's name resolves to it at the minimum score", async () => {
    const db = fakeDb(byQuery([
      { brandId: "44", name: "KBShimmer", matched: "KBShimmer" },
      { brandId: "44", name: "KBShimmer", matched: "kb shimmer" },
    ]));
    assert.deepEqual(await resolveBrandFromText(" Kbs ", USER, db), { brandId: 44, name: "KBShimmer", score: BRAND_MATCH_MIN_SIMILARITY });
    assert.equal(db.calls[0].sql, RESOLVE_BRAND_SQL);
    assert.equal(db.calls[1].sql, RESOLVE_BRAND_PREFIX_SQL);
    assert.deepEqual(db.calls[1].params, ["kbs", USER]);
  });

  it("two brands sharing the prefix: no match", async () => {
    const db = fakeDb(byQuery([
      { brandId: "44", name: "KBShimmer", matched: "KBShimmer" },
      { brandId: "45", name: "KB Lacquer", matched: "KB Lacquer" },
    ]));
    assert.equal(await resolveBrandFromText("kbs", USER, db), null);
  });

  it("a read that is a whole word of the name is not an abbreviation: no match", async () => {
    const db = fakeDb(byQuery([{ brandId: "9", name: "Holo Taco", matched: "Holo Taco" }]));
    assert.equal(await resolveBrandFromText("Holo", USER, db), null);
  });

  it("short or multi-word reads never run the prefix query", async () => {
    for (const text of ["kb", "Hush Hush", "k.b"]) {
      const db = fakeDb(byQuery([{ brandId: "44", name: "KBShimmer", matched: "KBShimmer" }]));
      assert.equal(await resolveBrandFromText(text, USER, db), null, text);
      assert.equal(db.calls.length, 1, text);
    }
  });

  it("hint mode never runs the prefix query", async () => {
    const db = fakeDb(byQuery([{ brandId: "44", name: "KBShimmer", matched: "KBShimmer" }]));
    assert.equal(await resolveBrandFromText("kbs", USER, db, { mode: "hint" }), null);
    assert.equal(db.calls.length, 1);
  });

  it("the prefix SQL compares letters and digits only, names and aliases, without LIKE", () => {
    assert.match(RESOLVE_BRAND_PREFIX_SQL, /starts_with\(regexp_replace\(lower\(m\.matched\), '\[\^a-z0-9\]', '', 'g'\), \$1::text\)/);
    assert.match(RESOLVE_BRAND_PREFIX_SQL, /brand_alias/);
    assert.doesNotMatch(RESOLVE_BRAND_PREFIX_SQL, /LIKE/);
  });
});

describe("lib/brand-resolve — read mode: generic words and reader notes (#582)", () => {
  // The prefix query over a small catalog, as Postgres answers it; trigram similarity finds nothing.
  const catalogDb = (...names) => fakeDb((sql, params) =>
    sql === RESOLVE_BRAND_PREFIX_SQL
      ? names
          .map((name, i) => ({ brandId: String(i + 1), name, matched: name }))
          .filter((r) => r.name.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(params[0]))
      : []);
  const catalog = () => catalogDb("Cracked Polish", "KBShimmer", "Holo Taco", "Starrily", "ILNP", "Polished for Days", "Dam Nail Polish");
  const nameOf = async (text, db = catalog()) => (await resolveBrandFromText(text, USER, db))?.name ?? null;

  it("a read that is the name without its generic trailing words resolves", async () => {
    assert.equal(await nameOf("CRACKED"), "Cracked Polish");
    assert.equal(await nameOf("Dam"), "Dam Nail Polish");
  });

  it("bracketed reader notes are dropped before every lookup", async () => {
    const db = catalog();
    assert.equal(await nameOf("kbs (logo)", db), "KBShimmer");
    assert.deepEqual(db.calls.map((c) => c.params[0]), ["kbs", "kbs"]);
    assert.equal(stripReaderNotes("KBShimmer [stylized]"), "KBShimmer");
    assert.equal(stripReaderNotes("(logo)"), "(logo)", "nothing but a note stays as it is");
  });

  it("two brands that qualify, or share the word, stay unresolved", async () => {
    assert.equal(await nameOf("Cracked", catalogDb("Cracked Polish", "Cracked Lacquer")), null);
    assert.equal(await nameOf("Loud", catalogDb("Loud Lacquer", "LOUD Limited")), null);
  });

  it("ambiguity is judged over every brand, however many aliases the first one has", async () => {
    assert.doesNotMatch(RESOLVE_BRAND_PREFIX_SQL, /LIMIT/);
    const aliases = Array.from({ length: 12 }, (_, i) => ({ brandId: "1", name: "Cracked Polish", matched: `Cracked Polish ${i}` }));
    const rows = [{ brandId: "1", name: "Cracked Polish", matched: "Cracked Polish" }, ...aliases];
    const db = (all) => fakeDb((sql) => (sql === RESOLVE_BRAND_PREFIX_SQL ? all : []));
    assert.equal(await nameOf("CRACKED", db(rows)), "Cracked Polish");
    assert.equal(await nameOf("CRACKED", db([...rows, { brandId: "2", name: "Cracked Lacquer", matched: "Cracked Lacquer" }])), null);
  });

  it("generic and finish words never resolve", async () => {
    assert.equal(await nameOf("Polish"), null);
    assert.equal(await nameOf("Holo"), null);
    assert.equal(await nameOf("Holo", catalogDb("Holo Polish")), null);
    assert.equal(await nameOf("Nail", catalogDb("Nail Polish")), null);
  });

  it("shade names, absent brands, fragments and garbage stay unresolved", async () => {
    for (const text of ["LIBERTY", "HERA", "Degeneration", "OCKWOR", "2boux", "HipShimmer", "Fourth Ray", "Hush Hush", "Loud Lacquer"]) {
      assert.equal(await nameOf(text), null, text);
    }
  });

  it("brandCoreName", () => {
    assert.equal(brandCoreName("Bee's Knees Lacquer"), "Bee's Knees");
    assert.equal(brandCoreName("KBShimmer"), null);
    assert.equal(brandCoreName("Nail Polish"), null);
  });
});

describe("lib/brand-resolve — listCatalogBrandNames", () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ name: `Brand ${i}` }));

  it("the cap, and a list over it is flagged truncated", async () => {
    assert.equal(CATALOG_BRAND_NAMES_CAP, 300);
    const over = await listCatalogBrandNames(fakeDb(rows(301)));
    assert.equal(over.names.length, 300);
    assert.equal(over.truncated, true);
    const short = await listCatalogBrandNames(fakeDb(rows(48)));
    assert.equal(short.names.length, 48);
    assert.equal(short.truncated, false);
  });

  it("lists only brands with a live shared color shade (never a private submission)", () => {
    assert.match(SELECT_CATALOG_BRAND_NAMES_SQL, /s\.status = 'active'/);
    assert.doesNotMatch(SELECT_CATALOG_BRAND_NAMES_SQL, /user_submitted/);
    assert.match(SELECT_CATALOG_BRAND_NAMES_SQL, /product_category = 'color'/);
    assert.match(SELECT_CATALOG_BRAND_NAMES_SQL, /merged_into_shade_id IS NULL/);
    assert.match(SELECT_CATALOG_BRAND_NAMES_SQL, /ORDER BY b\.name_canonical/);
    assert.match(SELECT_CATALOG_BRAND_NAMES_SQL, /LIMIT 301/);
    // Synthetic fixture brands (`__TEST__`, `__TEST__ACL__`) are never named to the model.
    assert.ok(SELECT_CATALOG_BRAND_NAMES_SQL.includes("b.name_canonical NOT LIKE '\\_\\_%'"));
  });
});

describe("lib/brand-resolve — listBrandShadeNames", () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ name: `Shade ${i}` }));

  it("401 rows are trimmed to the cap and flagged truncated", async () => {
    const db = fakeDb(rows(401));
    const out = await listBrandShadeNames(3, 7, db);
    assert.equal(out.names.length, 400);
    assert.equal(out.truncated, true);
    assert.deepEqual(db.calls[0].params, [3, 7]);
  });

  it("a short list is returned whole", async () => {
    const out = await listBrandShadeNames(3, 7, fakeDb(rows(12)));
    assert.equal(out.names.length, 12);
    assert.equal(out.truncated, false);
    assert.equal(out.names[0], "Shade 0");
  });

  it("exactly the cap is not truncated", async () => {
    const out = await listBrandShadeNames(3, 7, fakeDb(rows(400)));
    assert.equal(out.names.length, 400);
    assert.equal(out.truncated, false);
  });

  it("the SQL is scoped to the caller's own private shades and to live bottle categories (never accessories)", () => {
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /s\.brand_id = \$1/);
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /created_by_user_id = \$2/);
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /merged_into_shade_id IS NULL/);
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /product_category IN \('color', 'topper', 'top_coat', 'base_coat', 'treatment'\)/);
    assert.ok(!/accessory/.test(SELECT_BRAND_SHADE_NAMES_SQL));
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /ORDER BY s\.shade_name_canonical/);
    assert.match(SELECT_BRAND_SHADE_NAMES_SQL, /LIMIT 401/);
  });
});

describe("lib/brand-resolve — refs", () => {
  it("an unmatched brand keeps the raw text and the source", () => {
    assert.deepEqual(toBrandRef(null, "Loud", "hint"), { brandId: null, name: "Loud", source: "hint" });
  });

  it("a matched brand carries the canonical name and the id as a string", () => {
    const resolved = { brandId: 3, name: "Loud Lacquer", score: 0.71 };
    assert.deepEqual(toBrandRef(resolved, "loud", "read"), { brandId: "3", name: "Loud Lacquer", source: "read" });
  });

  it("the hint echo is the raw text plus what it resolved to", () => {
    assert.deepEqual(toBrandHintEcho({ brandId: 3, name: "Loud Lacquer", score: 0.71 }, "loud"), {
      raw: "loud",
      brandId: "3",
      name: "Loud Lacquer",
    });
    assert.deepEqual(toBrandHintEcho(null, "loud"), { raw: "loud", brandId: null, name: "loud" });
  });
});
