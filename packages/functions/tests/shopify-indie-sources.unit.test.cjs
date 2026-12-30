const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");

const {
  ShopifyGenericConnector,
  SHOPIFY_SOURCE_BASE_URLS,
  SHOPIFY_SOURCES_PENDING_APPROVAL,
  isShopifySourceEnabledByDefault,
  SHOPIFY_RETAILER_SOURCES,
  isShopifyRetailerSource,
  resolveShopifyVendor,
} = require("../dist/lib/connectors/shopify-generic");
const { sourceBlockedReason } = require("../dist/lib/ingestion-run-guard");
const { SUPPORTED_SOURCES } = require("../dist/lib/connectors/generated-types");

const REPO_ROOT = resolve(__dirname, "../../..");
/** Names were added to every source later (source-display-names.unit.test.cjs), not by its own migration. */
const withoutDisplayName = (key, value) => (key === "displayName" ? undefined : value);
/** These got their vendorAliases later too (split-brands.unit.test.cjs). */
const ALIASED_LATER = ["GlamPolishShopify", "MavalaShopify", "DndShopify"];
/** Known-blocked since 2026-12-28: only the terms link, notes, verification and `blocked` changed. */
const BLOCKED_LATER = ["RevlonShopify"];
const SEED_SQL = readFileSync(resolve(REPO_ROOT, "docs/seed_data_sources.sql"), "utf8");
const MIGRATIONS_DIR = resolve(__dirname, "../migrations");

/** The VALUES tuple for `name` in a data_source INSERT, as raw SQL text. */
function seedTuple(sql, name) {
  const start = sql.indexOf(`'${name}',`);
  assert.notEqual(start, -1, `${name} missing`);
  return sql.slice(start, sql.indexOf("::jsonb", start));
}

describe("indie Shopify sources (#273, #328)", () => {
  const SIGNED_OFF = {
    PahlishShopify: "https://pahlish.com",
    EmilyDeMollyShopify: "https://emilydemolly.com",
    CirqueColorsShopify: "https://cirquecolors.com",
  };

  it("any source still pending approval is a supported source, auto-provisioned disabled and seeded disabled", () => {
    for (const source of SHOPIFY_SOURCES_PENDING_APPROVAL) {
      assert.ok(SUPPORTED_SOURCES.includes(source), `${source} not in generated SUPPORTED_SOURCES`);
      assert.match(SHOPIFY_SOURCE_BASE_URLS[source] ?? "", /^https:\/\//, `${source} has no base URL`);
      assert.equal(isShopifySourceEnabledByDefault(source), false, source);
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /,\s*false,\s*'\{/, `${source} must be seeded with enabled=false`);
      assert.match(tuple, /"pendingApproval": true/, source);
    }
  });

  it("enables approved sources: Night Owl Lacquer (decision D2)", () => {
    assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has("NightOwlLacquerShopify"), false);
    assert.equal(isShopifySourceEnabledByDefault("NightOwlLacquerShopify"), true);
    const tuple = seedTuple(SEED_SQL, "NightOwlLacquerShopify");
    assert.match(tuple, /,\s*true,\s*'\{/, "NightOwlLacquerShopify must be seeded enabled");
    assert.doesNotMatch(tuple, /"pendingApproval"/);
  });

  it("enables the three stores that signed off on 2026-10-19", () => {
    for (const [source, baseUrl] of Object.entries(SIGNED_OFF)) {
      assert.ok(SUPPORTED_SOURCES.includes(source), source);
      assert.equal(SHOPIFY_SOURCE_BASE_URLS[source], baseUrl, source);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(source), false, source);
      assert.equal(isShopifySourceEnabledByDefault(source), true, source);
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /,\s*true,\s*'\{/, `${source} must be seeded enabled`);
      assert.doesNotMatch(tuple, /"pendingApproval"/, source);
      assert.match(tuple, /acceptable use confirmed: the owner reports the store signed off on 2026-10-19/, source);
      assert.doesNotMatch(tuple, /Disabled pending|not yet confirmed/, source);
    }
  });

  const BATCH_3 = {
    StellaChromaShopify: "https://stellachroma.com",
    LemmingLacquerShopify: "https://lemminglacquer.com",
    SweetAndSourLacquerShopify: "https://sweetandsourlacquer.com",
  };

  it("enables the three stores whose written permission arrived on 2026-10-22 (batch 3)", () => {
    for (const [source, baseUrl] of Object.entries(BATCH_3)) {
      assert.ok(SUPPORTED_SOURCES.includes(source), source);
      assert.equal(SHOPIFY_SOURCE_BASE_URLS[source], baseUrl, source);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(source), false, source);
      assert.equal(isShopifySourceEnabledByDefault(source), true, source);
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /,\s*true,\s*'\{/, `${source} must be seeded enabled`);
      assert.doesNotMatch(tuple, /"pendingApproval"/, source);
      assert.match(tuple, /written permission received by the owner by email on 2026-10-22/, source);
      assert.match(tuple, /policies\/terms-of-service/, `${source} notes must name the terms page`);
      assert.doesNotMatch(tuple, /Disabled pending|not yet confirmed/, source);
    }
  });

  it("the batch 3 migration inserts the stores enabled, marks its rows, and its Down reverts only those (#394 pattern)", () => {
    const files = readdirSync(MIGRATIONS_DIR).sort();
    const file = files.find((entry) => entry.endsWith("_add-approved-indie-shopify-sources.sql"));
    assert.ok(file, "batch 3 migration missing");
    const id = file.split("_")[0];
    const sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
    const at = sql.search(/^\s*--[\s-]*down\s+migration/im);
    const up = sql.slice(0, at);
    const down = sql.slice(at);
    for (const source of Object.keys(BATCH_3)) {
      assert.ok(up.includes(`'${source}'`), `${source} not inserted`);
      assert.ok(down.includes(`'${source}'`), `${source} not reverted`);
    }
    assert.equal((up.match(new RegExp(`"insertedByMigration": "${id}"`, "g")) || []).length, 3, "each inserted row is marked");
    assert.match(up, /EXCLUDED\.metadata - 'insertedByMigration'/, "a pre-existing row must never be marked as inserted");
    assert.match(up, /enabled\s+=\s+true/);
    assert.ok(up.includes(`"enabledByMigration": "${id}"`), "a pre-existing disabled row is marked as enabled here");
    assert.match(up, /WHERE name = 'NightOwlLacquerShopify'\s+AND metadata->>'pendingApproval' = 'true'/, "Night Owl is enabled only while pending");
    assert.match(down, new RegExp(`metadata->>'insertedByMigration' = '${id}'\\s+AND NOT EXISTS`), "down deletes only marked rows without history");
    assert.ok(down.includes(`metadata->>'enabledByMigration' = '${id}'`), "down re-disables only rows this migration enabled");
    assert.doesNotMatch(down, /DELETE FROM data_source[^;]*NightOwl/, "Night Owl is never deleted");
  });

  it("a migration inserts the indie sources disabled and another enables the signed-off ones", () => {
    const read = (suffix) =>
      readdirSync(MIGRATIONS_DIR)
        .filter((file) => file.endsWith(suffix))
        .map((file) => readFileSync(resolve(MIGRATIONS_DIR, file), "utf8"))
        .map((migration) => migration.slice(0, migration.indexOf("-- Down Migration")))[0];
    for (const suffix of ["_add-indie-shopify-sources.sql", "_add-more-indie-shopify-sources.sql"]) {
      const up = read(suffix);
      assert.ok(up, `${suffix} missing`);
      assert.match(up, /enabled\s+=\s+false/, "an existing row must be disabled on conflict");
    }
    const enable = read("_enable-signed-off-indie-sources.sql");
    assert.ok(enable, "enable migration missing");
    assert.match(enable, /enabled = true/);
    for (const source of Object.keys(SIGNED_OFF)) {
      assert.ok(enable.includes(`'${source}'`), `${source} not enabled by the migration`);
    }
    assert.match(enable, /metadata->>'pendingApproval' = 'true'/, "must only touch rows still pending");
    const down = readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith("_enable-signed-off-indie-sources.sql"))
      .map((file) => readFileSync(resolve(MIGRATIONS_DIR, file), "utf8"))[0];
    assert.match(
      down.slice(down.indexOf("-- Down Migration")),
      /metadata->>'enabledByMigration' = '20261019020000000'/,
      "down must only revert rows this migration enabled"
    );
  });

  it("rolling back the second indie migration deletes only the rows it inserted (#375)", () => {
    const files = readdirSync(MIGRATIONS_DIR).sort();
    const addMore = files.find((file) => file.endsWith("_add-more-indie-shopify-sources.sql"));
    const guard = files.find((file) => file.endsWith("_guard-more-indie-shopify-sources-rollback.sql"));
    assert.ok(addMore && guard, "migrations missing");
    assert.ok(guard > addMore, "the guard must be rolled back before the migration it protects");
    const split = (file) => {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
      const at = sql.search(/^\s*--[\s-]*down\s+migration/im);
      return { up: sql.slice(0, at), down: sql.slice(at) };
    };
    const addMoreDown = split(addMore).down;
    const deleted = addMoreDown.match(/DELETE FROM data_source AS ds\s+WHERE ds\.name IN \(([^)]*)\)/);
    assert.ok(deleted, "the original rollback DELETE changed; re-check the guard");
    const deletedNames = deleted[1].match(/'[^']+'/g);

    const { up, down } = split(guard);
    const marker = `'{"insertedByMigration": "${addMore.split("_")[0]}"}'`;
    // Up marks only rows the original migration inserted: found by its own pgmigrations row,
    // created in the seconds before it was recorded, and never an auto-provisioned row.
    assert.ok(up.includes(marker), "up must stamp the marker");
    assert.ok(up.includes(`m.name = '${addMore.replace(/\.sql$/, "")}'`), "up must read the original's run_on");
    assert.match(up, /NOT COALESCE\(ds\.metadata \? 'autoProvisioned', false\)/);
    assert.match(up, /ds\.created_at <= m\.run_on\s+AND ds\.created_at > m\.run_on - interval '10 seconds'/);
    for (const name of deletedNames) assert.ok(up.includes(name), `${name} not marked`);

    // Down leaves a guard that skips the delete of every unmarked row the original DELETE targets.
    assert.match(down, /CREATE TRIGGER data_source_keep_preexisting_indie_shopify_rows\s+BEFORE DELETE ON data_source\s+FOR EACH ROW/);
    const when = down.match(/WHEN \(([\s\S]*?)\)\s+EXECUTE FUNCTION/);
    assert.ok(when, "guard needs a WHEN clause");
    for (const name of deletedNames) assert.ok(when[1].includes(name), `${name} not guarded`);
    assert.match(
      when[1],
      new RegExp(`\\(OLD\\.metadata->>'insertedByMigration'\\) IS DISTINCT FROM '${addMore.split("_")[0]}'`),
      "only unmarked rows may be kept"
    );
    assert.match(down, /RETURN NULL;/, "the guard must skip the delete, not fail the rollback");
    assert.doesNotMatch(down, /DROP FUNCTION|- 'insertedByMigration'/, "down must keep the guard and the marker");
  });

  it("rolling back the first indie migration deletes only the rows it inserted", () => {
    const files = readdirSync(MIGRATIONS_DIR).sort();
    const addIndie = files.find((file) => file.endsWith("_add-indie-shopify-sources.sql"));
    const guard = files.find((file) => file.endsWith("_guard-indie-shopify-sources-rollback.sql"));
    assert.ok(addIndie && guard, "migrations missing");
    assert.ok(guard > addIndie, "the guard must be rolled back before the migration it protects");
    const split = (file) => {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
      const at = sql.search(/^\s*--[\s-]*down\s+migration/im);
      return { up: sql.slice(0, at), down: sql.slice(at) };
    };
    const addIndieDown = split(addIndie).down;
    const deleted = addIndieDown.match(/DELETE FROM data_source AS ds\s+WHERE ds\.name IN \(([^)]*)\)/);
    assert.ok(deleted, "the original rollback DELETE changed; re-check the guard");
    const deletedNames = deleted[1].match(/'[^']+'/g);

    const { up, down } = split(guard);
    const marker = `'{"insertedByMigration": "${addIndie.split("_")[0]}"}'`;
    // Up marks only rows the original migration inserted: found by its own pgmigrations row,
    // created in the seconds before it was recorded, and never an auto-provisioned row.
    assert.ok(up.includes(marker), "up must stamp the marker");
    assert.ok(up.includes(`m.name = '${addIndie.replace(/\.sql$/, "")}'`), "up must read the original's run_on");
    assert.match(up, /NOT COALESCE\(ds\.metadata \? 'autoProvisioned', false\)/);
    assert.match(up, /ds\.created_at <= m\.run_on\s+AND ds\.created_at > m\.run_on - interval '10 seconds'/);
    for (const name of deletedNames) assert.ok(up.includes(name), `${name} not marked`);

    // Down leaves a guard that skips the delete of every unmarked row the original DELETE targets.
    assert.match(down, /CREATE TRIGGER data_source_keep_preexisting_nightowl_pahlish_rows\s+BEFORE DELETE ON data_source\s+FOR EACH ROW/);
    const when = down.match(/WHEN \(([\s\S]*?)\)\s+EXECUTE FUNCTION/);
    assert.ok(when, "guard needs a WHEN clause");
    for (const name of deletedNames) assert.ok(when[1].includes(name), `${name} not guarded`);
    assert.match(
      when[1],
      new RegExp(`\\(OLD\\.metadata->>'insertedByMigration'\\) IS DISTINCT FROM '${addIndie.split("_")[0]}'`),
      "only unmarked rows may be kept"
    );
    assert.match(down, /RETURN NULL;/, "the guard must skip the delete, not fail the rollback");
    assert.doesNotMatch(down, /DROP FUNCTION|- 'insertedByMigration'/, "down must keep the guard and the marker");
  });
});

describe("resolveShopifyVendor", () => {
  it("keeps a real vendor", () => {
    assert.equal(resolveShopifyVendor("Night Owl Lacquer", "Fallback"), "Night Owl Lacquer");
  });

  it("uses the brand's casing for an all-caps vendor that spells it (Stella Chroma)", () => {
    assert.equal(resolveShopifyVendor("STELLA CHROMA", "Stella Chroma"), "Stella Chroma");
    assert.equal(resolveShopifyVendor("Emily de Molly", "Emily De Molly"), "Emily de Molly");
    assert.equal(resolveShopifyVendor("ILNP", "Stella Chroma"), "ILNP");
  });

  it("falls back to the source brand for missing or placeholder vendors", () => {
    for (const vendor of [null, undefined, "", "  ", "vendor-unknown", "Vendor-Unknown", "Default Vendor"]) {
      assert.equal(resolveShopifyVendor(vendor, "Night Owl Lacquer"), "Night Owl Lacquer", String(vendor));
    }
  });
});

describe("generic Shopify connector with a placeholder vendor", () => {
  let originalFetch;
  let originalEndpoint;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
    delete process.env.AZURE_OPENAI_ENDPOINT; // keep color-name detection offline
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          products: [
            {
              id: 1,
              title: "Seance Wine",
              handle: "seance-wine",
              vendor: "vendor-unknown",
              product_type: "Polish",
              tags: ["Fall", "Halloween"],
              published_at: "2026-10-01T00:00:00Z",
              variants: [{ id: 11, title: "Default Title", option1: "Default Title" }],
              images: [],
            },
          ],
        }),
    });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEndpoint !== undefined) process.env.AZURE_OPENAI_ENDPOINT = originalEndpoint;
  });

  it("uses the brand derived from the source name", async () => {
    const result = await new ShopifyGenericConnector("NightOwlLacquerShopify").pullProducts({
      searchTerm: "",
      page: 1,
      pageSize: 50,
      maxRecords: 50,
    });
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0].normalized.brand, "Night Owl Lacquer");
    assert.equal(result.records[0].normalized.productUrl, "https://nightowllacquer.com/products/seance-wine");
  });
});

describe("Polish Pickup retailer source", () => {
  it("is pending approval, disabled by default and has its base URL", () => {
    assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has("PolishPickupShopify"), true);
    assert.equal(SHOPIFY_SOURCE_BASE_URLS.PolishPickupShopify, "https://polishpickup.com");
    assert.equal(isShopifySourceEnabledByDefault("PolishPickupShopify"), false);
    assert.ok(SUPPORTED_SOURCES.includes("PolishPickupShopify"));
  });
});

describe("Hypnotic Polish retailer source", () => {
  it("is pending approval, disabled by default and has its base URL", () => {
    assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has("HypnoticPolishShopify"), true);
    assert.equal(SHOPIFY_SOURCE_BASE_URLS.HypnoticPolishShopify, "https://www.hypnoticpolish.com");
    assert.equal(isShopifySourceEnabledByDefault("HypnoticPolishShopify"), false);
    assert.ok(SUPPORTED_SOURCES.includes("HypnoticPolishShopify"));
  });
});

describe("Phase B retailer migrations", () => {
  /** The metadata JSON of `name`'s VALUES tuple (SQL quotes undone), parsed. */
  const metadataOf = (sql, name) => {
    const tuple = seedTuple(sql, name);
    const literal = tuple.slice(tuple.indexOf("'{"), tuple.lastIndexOf("}'") + 1);
    return JSON.parse(literal.slice(1).replace(/''/g, "'"), withoutDisplayName);
  };

  for (const [name, file] of [
    ["HarlowAndCoShopify", "20261108120000000_add-harlow-and-co-source.sql"],
    ["BeyondPolishShopify", "20261108130000000_add-beyond-polish-source.sql"],
    ["HypnoticPolishShopify", "20261108140000000_add-hypnotic-polish-source.sql"],
  ]) {
    it(`${name}: the migration inserts the seed's metadata plus its insertedByMigration stamp`, () => {
      const migration = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
      const fromMigration = metadataOf(migration, name);
      assert.equal(fromMigration.insertedByMigration, file.split("_")[0]);
      delete fromMigration.insertedByMigration;
      // D28 (migration 20261110130000000) turned images on for the two enabled retailers after
      // registration: the seed is the insert plus that flag and its note sentence.
      const seeded = metadataOf(SEED_SQL, name);
      if (seeded.imagesPermitted === true) {
        const d28Note =
          " Images: stored since 2026-11-10 by the owner's decision (D28) without a written OK from the store that names images; ask the store for the record.";
        assert.ok(seeded.notes.endsWith(d28Note), name);
        seeded.notes = seeded.notes.slice(0, -d28Note.length);
        delete seeded.imagesPermitted;
      }
      assert.deepEqual(fromMigration, seeded);
    });
  }

  it("Hypnotic maps no vendor away from a catalog brand name (Bee's Knees Lacquer stays itself)", () => {
    const aliases = metadataOf(SEED_SQL, "HypnoticPolishShopify").vendorAliases;
    assert.deepEqual(aliases, { "Cuticula Nail Lacquer": "Cuticula" });
  });
});

describe("clause-free brand stores (brand sources plan, Task 10)", () => {
  const ENABLED = {
    DeborahLippmannShopify: "https://deborahlippmann.com",
    LondontownShopify: "https://londontownusa.com",
    CoteShopify: "https://coteshop.co",
    ManucuristShopify: "https://manucurist.com",
    OliveAndJuneShopify: "https://oliveandjune.com",
    PiggyPaintShopify: "https://piggypaint.com",
    WetNWildShopify: "https://wetnwildbeauty.com",
    AlchemyLacquersShopify: "https://alchemylacquers.com",
    PenelopeLuzShopify: "https://penelopeluz.com",
    NoodlesNailPolishShopify: "https://noodlesnailpolish.com",
  };
  const PENDING = {
    MavalaShopify: "https://mavala.com",
    CndShopify: "https://cnd.com",
    BarryMShopify: "https://barrym.com",
  };
  const FILE = "20261108150000000_add-brand-shopify-sources.sql";
  const metadataOf = (sql, name) => {
    const tuple = seedTuple(sql, name);
    const literal = tuple.slice(tuple.indexOf("'{"), tuple.lastIndexOf("}'") + 1);
    return JSON.parse(literal.slice(1).replace(/''/g, "'"), withoutDisplayName);
  };

  it("registers the ten enabled stores as brand stores with their base URLs", () => {
    for (const [source, baseUrl] of Object.entries(ENABLED)) {
      assert.ok(SUPPORTED_SOURCES.includes(source), source);
      assert.equal(SHOPIFY_SOURCE_BASE_URLS[source], baseUrl, source);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(source), false, source);
      assert.equal(SHOPIFY_RETAILER_SOURCES.has(source), false, source);
      assert.equal(isShopifySourceEnabledByDefault(source), true, source);
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /,\s*true,\s*'\{/, `${source} must be seeded enabled`);
      assert.doesNotMatch(tuple, /"pendingApproval"/, source);
      assert.doesNotMatch(tuple, /"kind"/, source);
      assert.doesNotMatch(tuple, /"imagesPermitted"/, source);
      const meta = metadataOf(SEED_SQL, source);
      assert.equal(meta.verification.termsScrapingClause, false, source);
      assert.match(meta.currency, /^[A-Z]{3}$/, source);
    }
  });

  it("registers CND, Barry M and Mavala disabled and pending (terms unread)", () => {
    for (const [source, baseUrl] of Object.entries(PENDING)) {
      assert.ok(SUPPORTED_SOURCES.includes(source), source);
      assert.equal(SHOPIFY_SOURCE_BASE_URLS[source], baseUrl, source);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(source), true, source);
      assert.equal(SHOPIFY_RETAILER_SOURCES.has(source), false, source);
      assert.equal(isShopifySourceEnabledByDefault(source), false, source);
      const meta = metadataOf(SEED_SQL, source);
      assert.equal(meta.pendingApproval, true, source);
      assert.equal(meta.verification.termsScrapingClause, null, source);
    }
  });

  it("uses the probed currencies", () => {
    const currencies = Object.fromEntries(
      [...Object.keys(ENABLED), ...Object.keys(PENDING)].map((name) => [name, metadataOf(SEED_SQL, name).currency])
    );
    assert.equal(currencies.ManucuristShopify, "EUR");
    assert.equal(currencies.MavalaShopify, "CHF");
    assert.equal(currencies.BarryMShopify, "GBP");
    assert.equal(currencies.CndShopify, "USD");
  });

  it("the migration inserts the seed's metadata plus its stamp and its Down reverts only stamped rows", () => {
    const sql = readFileSync(resolve(MIGRATIONS_DIR, FILE), "utf8");
    const at = sql.search(/^\s*--[\s-]*down\s+migration/im);
    const up = sql.slice(0, at);
    const down = sql.slice(at);
    const id = FILE.split("_")[0];
    for (const name of [...Object.keys(ENABLED), ...Object.keys(PENDING)]) {
      const fromMigration = metadataOf(sql, name);
      assert.equal(fromMigration.insertedByMigration, id, name);
      delete fromMigration.insertedByMigration;
      const seeded = metadataOf(SEED_SQL, name);
      if (ALIASED_LATER.includes(name)) delete seeded.vendorAliases;
      // Migration 20261228231000000 added this one.
      if (name === "OliveAndJuneShopify") delete seeded.vendorAliases["O&J"];
      assert.deepEqual(fromMigration, seeded, name);
    }
    assert.match(up, /EXCLUDED\.metadata - 'insertedByMigration'/);
    assert.ok(up.includes(`"enabledByMigration": "${id}"`));
    assert.match(up, /ON CONFLICT \(name\) DO NOTHING/, "the pending rows are insert-only");
    for (const name of Object.keys(ENABLED)) assert.ok(down.includes(`'${name}'`), `${name} not reverted`);
    for (const name of Object.keys(PENDING)) assert.ok(down.includes(`'${name}'`), `${name} not reverted`);
    assert.match(down, new RegExp(`metadata->>'insertedByMigration' = '${id}'\\s+AND NOT EXISTS`));
    assert.ok(down.includes(`metadata->>'enabledByMigration' = '${id}'`));
  });
});

describe("clause-bound brand stores pending approval (brand sources plan, Task 12)", () => {
  const PENDING = {
    DazzleDryShopify: ["https://dazzledry.com", "USD", "Shopify"],
    SundaysShopify: ["https://dearsundays.com", "USD", "Shopify"],
    JinsoonShopify: ["https://jinsoon.com", "USD", "Shopify"],
    TenovertenShopify: ["https://tenoverten.com", "USD", "Shopify"],
    NailberryShopify: ["https://nailberry.co.uk", "GBP", "Shopify"],
    DndShopify: ["https://dndgel.com", "USD", "Shopify"],
    GlamPolishShopify: ["https://glampolish.com.au", "AUD", "Shopify"],
    NailHootShopify: ["https://nailhoot.com", "USD", "Shopify"],
    MoonShineManiShopify: ["https://moonshinemani.com", "USD", "Shopify"],
    FunLacquerShopify: ["https://funlacquer.com", "USD", "Shopify"],
    AnchorAndHeartShopify: ["https://anchorandheartlacquer.com", "USD", "Shopify"],
    ButterLondonShopify: ["https://butterlondon.com", "USD", "own"],
    EllaMilaShopify: ["https://ellamila.com", "USD", "own"],
    KiaraSkyShopify: ["https://kiarasky.com", "USD", "own"],
    StaticNailsShopify: ["https://staticnails.com", "USD", "own"],
    PacificaShopify: ["https://pacificabeauty.com", "USD", "own"],
    RevlonShopify: ["https://revlon.com", "USD", "own"],
    ModelonesShopify: ["https://modelones.com", "USD", "own"],
    DreamlandLacquerShopify: ["https://dreamlandlacquer.com", "USD", "own"],
    EtherealLacquerShopify: ["https://ethereallacquer.com", "USD", "own"],
  };
  const FILE = "20261108160000000_add-pending-clause-shopify-sources.sql";
  const metadataOf = (sql, name) => {
    const tuple = seedTuple(sql, name);
    const literal = tuple.slice(tuple.indexOf("'{"), tuple.lastIndexOf("}'") + 1);
    return JSON.parse(literal.slice(1).replace(/''/g, "'"), withoutDisplayName);
  };

  it("registers all twenty stores disabled, pending and clause-flagged", () => {
    assert.equal(Object.keys(PENDING).length, 20);
    for (const [source, [baseUrl, currency, clause]] of Object.entries(PENDING)) {
      assert.ok(SUPPORTED_SOURCES.includes(source), source);
      assert.equal(SHOPIFY_SOURCE_BASE_URLS[source], baseUrl, source);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(source), true, source);
      assert.equal(SHOPIFY_RETAILER_SOURCES.has(source), false, source);
      assert.equal(isShopifySourceEnabledByDefault(source), false, source);
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /,\s*false,\s*'\{/, `${source} must be seeded disabled`);
      assert.doesNotMatch(tuple, /"kind"/, source);
      assert.doesNotMatch(tuple, /"imagesPermitted"/, source);
      const meta = metadataOf(SEED_SQL, source);
      assert.equal(meta.pendingApproval, true, source);
      assert.equal(meta.verification.termsScrapingClause, true, source);
      assert.equal(meta.verification.robotsTxt, BLOCKED_LATER.includes(source) ? "site-allowed" : "products-json-not-disallowed", source);
      assert.equal(meta.blocked, BLOCKED_LATER.includes(source) ? "terms" : undefined, source);
      assert.equal(meta.currency, currency, source);
      assert.match(meta.notes, clause === "own" ? /Terms: own clause/ : /Terms: Shopify clause/, source);
      assert.match(meta.notes, /pending the owner's email/, source);
    }
  });

  it("DND's notes say it is gel only and needs a store filter that honours includeGel", () => {
    assert.match(metadataOf(SEED_SQL, "DndShopify").notes, /needs a store filter that honours includeGel before it can be enabled/);
  });

  it("the migration inserts the seed's metadata plus its stamp, insert-only, and its Down reverts only stamped rows", () => {
    const sql = readFileSync(resolve(MIGRATIONS_DIR, FILE), "utf8");
    const at = sql.search(/^\s*--[\s-]*down\s+migration/im);
    const up = sql.slice(0, at);
    const down = sql.slice(at);
    const id = FILE.split("_")[0];
    for (const name of Object.keys(PENDING)) {
      const fromMigration = metadataOf(sql, name);
      assert.equal(fromMigration.insertedByMigration, id, name);
      delete fromMigration.insertedByMigration;
      const seeded = metadataOf(SEED_SQL, name);
      if (ALIASED_LATER.includes(name)) delete seeded.vendorAliases;
      if (BLOCKED_LATER.includes(name)) {
        assert.ok(seeded.notes.startsWith(fromMigration.notes), `${name}: the older notes are kept`);
        for (const key of ["blocked", "notes", "verification"]) delete seeded[key], delete fromMigration[key];
      }
      assert.deepEqual(fromMigration, seeded, name);
      assert.ok(down.includes(`'${name}'`), `${name} not reverted`);
    }
    assert.match(up, /ON CONFLICT \(name\) DO NOTHING/, "the pending rows are insert-only");
    assert.doesNotMatch(up, /DO UPDATE/);
    assert.match(down, new RegExp(`metadata->>'insertedByMigration' = '${id}'\\s+AND NOT EXISTS`));
  });
});

describe("Revlon, known-blocked by its terms (#1060)", () => {
  const FILE = "20261228210000000_block-revlon-shopify.sql";

  it("is refused by the run guard even when somebody turns the row on", () => {
    const metadata = JSON.parse(/'(\{.*\})'?$/s.exec(seedTuple(SEED_SQL, "RevlonShopify"))[1].replace(/''/g, "'"));
    assert.equal(sourceBlockedReason({ metadata }), "terms");
    assert.match(metadata.notes, /answers 404/);
    assert.match(metadata.notes, /written OK or a product feed/);
    assert.equal(metadata.permission, undefined, "no store OK is claimed");
  });

  it("the migration writes the seed's notes, enables nothing, and its Down reverts only its own row", () => {
    const [up, down] = readFileSync(resolve(MIGRATIONS_DIR, FILE), "utf8").split("-- Down Migration");
    const note = /\|\| '( Update 2026-12-28: (?:[^']|'')*)'/.exec(up)[1];
    assert.ok(seedTuple(SEED_SQL, "RevlonShopify").includes(note));
    assert.doesNotMatch(up, /enabled\s*=|'permission'|pendingApproval/);
    assert.match(up, /WHERE name = 'RevlonShopify'\s+AND NOT \(metadata \? 'blocked'\)/);
    assert.match(down, /AND metadata->>'blockedByMigration' = '20261228210000000'/);
  });
});

describe("retailer source kind", () => {
  it("lists the four retailer sources", () => {
    assert.deepEqual(
      [...SHOPIFY_RETAILER_SOURCES].sort(),
      ["BeyondPolishShopify", "HarlowAndCoShopify", "HypnoticPolishShopify", "PolishPickupShopify"]
    );
    assert.equal(isShopifyRetailerSource("PolishPickupShopify"), true);
    assert.equal(isShopifyRetailerSource("NightOwlLacquerShopify"), false);
  });

  it("lists every source the seed registers with \"kind\": \"retailer\"", () => {
    const names = [...SEED_SQL.matchAll(/\(\s*'([A-Za-z0-9]+)',\s*'[a-z_]+',/g)].map((m) => m[1]);
    assert.ok(names.length > 10, "seed source names parsed");
    const retailers = names.filter((name) => /"kind": "retailer"/.test(seedTuple(SEED_SQL, name)));
    assert.ok(retailers.length >= 4, `retailer seed rows parsed: ${retailers.join(", ")}`);
    for (const name of retailers) {
      assert.equal(SHOPIFY_RETAILER_SOURCES.has(name), true, `${name} is seeded as a retailer but missing from SHOPIFY_RETAILER_SOURCES`);
    }
  });

  it("seeds Harlow & Co enabled as a CAD retailer that stores images by the owner's decision (D28)", () => {
    const tuple = seedTuple(SEED_SQL, "HarlowAndCoShopify");
    assert.match(tuple, /,\s*true,\s*'\{/, "HarlowAndCoShopify must be seeded enabled");
    assert.match(tuple, /"kind": "retailer"/);
    assert.match(tuple, /"currency": "CAD"/);
    assert.match(tuple, /"imagesPermitted": true/);
    assert.doesNotMatch(tuple, /"pendingApproval"/);
  });

  it("turns images on for Harlow & Co and Beyond Polish only, and never claims a store OK (D28)", () => {
    const migration = readFileSync(
      resolve(__dirname, "../migrations/20261110130000000_retailer-images-permitted.sql"),
      "utf8"
    );
    const [up, down] = migration.split("-- Down Migration");
    assert.match(up, /WHERE name IN \('HarlowAndCoShopify', 'BeyondPolishShopify'\)\s+AND NOT \(metadata \? 'imagesPermitted'\)/);
    assert.match(down, /metadata->>'imagesPermittedByMigration' = '20261110130000000'/);
    for (const source of ["HarlowAndCoShopify", "BeyondPolishShopify"]) {
      const tuple = seedTuple(SEED_SQL, source);
      assert.match(tuple, /"imagesPermitted": true/, source);
      assert.match(tuple, /by the owner''s decision \(D28\) without a written OK/, source);
      assert.doesNotMatch(tuple, /Acceptable use confirmed/, source);
    }
    for (const source of ["HypnoticPolishShopify", "PolishPickupShopify"]) {
      assert.doesNotMatch(seedTuple(SEED_SQL, source), /"imagesPermitted"/, source);
    }
  });
});
