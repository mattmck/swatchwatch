// WooCommerce Store API sources (brand sources plan, Task 16): ILNP and KBShimmer known-blocked and
// seeded disabled; Picture Polish registered pending, then enabled on 2026-11-10 by the owner's
// decision without a store OK (migration 20261110120000000;
// tests/enabled-brand-sources-2026-11-10.unit.test.cjs checks that migration). ILNP unblocked on
// 2026-11-25 with metadata.robotsOverride, still pending (migration 20261125120000000). KBShimmer's
// known-blocked mark lifted on 2026-12-28 on the owner's instruction (migration 20261228200000000);
// the store still answered a Cloudflare challenge that day.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const { CONNECTOR_SOURCES_PENDING_APPROVAL, isRunnableProtocol, protocolOf } = require("../dist/lib/connectors/registry");
const { SUPPORTED_SOURCES } = require("../dist/lib/connectors/generated-types");
const { SHOPIFY_SOURCES_PENDING_APPROVAL } = require("../dist/lib/connectors/shopify-generic");
const { readSourceSettings } = require("../dist/lib/source-settings");

const REPO_ROOT = resolve(__dirname, "../../..");
/** Names were added to every source later (source-display-names.unit.test.cjs), not by its own migration. */
const withoutDisplayName = (key, value) => (key === "displayName" ? undefined : value);
const SEED_SQL = readFileSync(resolve(REPO_ROOT, "docs/seed_data_sources.sql"), "utf8");
const FILE = "20261108180000000_add-woocommerce-sources.sql";
const MIGRATION = readFileSync(resolve(__dirname, "../migrations", FILE), "utf8");
const UNBLOCK_FILE = "20261125120000000_unblock-ilnp-woocommerce.sql";
const UNBLOCK_MIGRATION = readFileSync(resolve(__dirname, "../migrations", UNBLOCK_FILE), "utf8");
const KBS_UNBLOCK_FILE = "20261228200000000_unblock-kbshimmer-woocommerce.sql";
const KBS_UNBLOCK_MIGRATION = readFileSync(resolve(__dirname, "../migrations", KBS_UNBLOCK_FILE), "utf8");

// Enabled on 2026-11-10 by the owner's decision (no store OK); the rest stay pending.
const ENABLED = new Set(["PicturePolishWooCommerce"]);

// The seeded (current) state.
const SOURCES = {
  PicturePolishWooCommerce: { baseUrl: "https://picturepolish.com.au", brand: "Picture Polish", currency: "AUD", blocked: undefined },
  IlnpWooCommerce: { baseUrl: "https://www.ilnp.com", brand: "ILNP", currency: "USD", blocked: undefined },
  KbshimmerWooCommerce: { baseUrl: "https://kbshimmer.com", brand: "KBShimmer", currency: "USD", blocked: undefined },
};
// Unblocked later: ILNP by 20261125120000000 (registered as https://ilnp.com, blocked for robots,
// now with robotsOverride); KBShimmer by 20261228200000000 (blocked for cloudflare, no override).
const UNBLOCKED = {
  IlnpWooCommerce: { registeredBaseUrl: "https://ilnp.com", blocked: "robots", robotsOverride: true },
  KbshimmerWooCommerce: { registeredBaseUrl: "https://kbshimmer.com", blocked: "cloudflare", robotsOverride: false },
};

function seedTuple(sql, name) {
  const start = sql.indexOf(`'${name}',`);
  assert.notEqual(start, -1, `${name} missing`);
  return sql.slice(start, sql.indexOf("::jsonb", start));
}

const metadataOf = (sql, name) => {
  const tuple = seedTuple(sql, name);
  const literal = tuple.slice(tuple.indexOf("'{"), tuple.lastIndexOf("}'") + 1);
  return JSON.parse(literal.slice(1).replace(/''/g, "'"), withoutDisplayName);
};

describe("WooCommerce sources", () => {
  for (const [name, expected] of Object.entries(SOURCES)) {
    const enabled = ENABLED.has(name);
    it(`${name} is a supported WooCommerce source, seeded ${enabled ? "enabled (owner decision 2026-11-10)" : "disabled and pending"}`, () => {
      assert.ok(SUPPORTED_SOURCES.includes(name));
      assert.equal(protocolOf(name), "WooCommerce");
      assert.equal(isRunnableProtocol("WooCommerce"), true);
      assert.equal(CONNECTOR_SOURCES_PENDING_APPROVAL.has(name), !enabled);
      assert.equal(SHOPIFY_SOURCES_PENDING_APPROVAL.has(name), false);
      const tuple = seedTuple(SEED_SQL, name);
      assert.ok(tuple.includes(`'${expected.baseUrl}',`), name);
      assert.match(tuple, enabled ? /,\s*true,\s*'\{/ : /,\s*false,\s*'\{/, `${name} seeded ${enabled ? "enabled" : "disabled"}`);
      const meta = metadataOf(SEED_SQL, name);
      assert.equal(meta.pendingApproval, enabled ? undefined : true);
      assert.equal(meta.kind, undefined, "a brand source");
      assert.equal(meta.brand, expected.brand);
      assert.equal(meta.currency, expected.currency);
      assert.equal(meta.blocked, expected.blocked);
      if (enabled) {
        assert.match(meta.notes, /Enabled on 2026-11-10 by the owner's decision without a store OK; ask the maker for the record\./);
        assert.doesNotMatch(meta.notes, /Acceptable use confirmed/);
      } else {
        assert.match(meta.notes, new RegExp(`Acceptable use confirmed by <name, role> at ${expected.brand} on <date> via <channel>: <summary>`));
      }
      const settings = readSourceSettings(meta, name);
      assert.equal(settings.kind, "brand");
      assert.equal(settings.brand, expected.brand);
      assert.equal(settings.robotsOverride !== null, UNBLOCKED[name]?.robotsOverride === true, `${name} robotsOverride`);
    });
  }

  it("Picture Polish records the 2026-11-08 Store API probe and the terms read on 2026-11-10", () => {
    const meta = metadataOf(SEED_SQL, "PicturePolishWooCommerce");
    assert.equal(meta.verification.storeApi, true);
    assert.equal(meta.verification.termsScrapingClause, true);
    assert.equal(meta.verification.termsCheckedAt, "2026-11-10");
    assert.equal(meta.verification.robotsTxt, "store-api-not-disallowed");
    assert.equal(typeof meta.verification.storeFilterPass, "number");
    assert.match(meta.notes, /answered 200/);
    assert.doesNotMatch(meta.notes, /Terms: not read yet|REGISTERED DISABLED AND PENDING/);
    assert.match(meta.notes, /https:\/\/picturepolish\.com\.au\/terms-conditions\//);
    assert.match(meta.notes, /data mining robots or other extraction tools/);
    assert.match(meta.notes, /prior written permission/);
    assert.match(meta.notes, /Linking our website is not permitted/);
    assert.match(meta.notes, /robots\.txt does not disallow \/wp-json\//);
    assert.match(meta.notes, /Enabled on 2026-11-10 by the owner's decision without a store OK; ask the maker for the record\./);
    assert.doesNotMatch(meta.notes, /Acceptable use confirmed/);
  });

  it("the migration inserts the seed's metadata plus its stamp, insert-only, and its Down reverts only the stamped rows", () => {
    const at = MIGRATION.search(/^\s*--[\s-]*down\s+migration/im);
    const up = MIGRATION.slice(0, at);
    const down = MIGRATION.slice(at);
    const id = FILE.split("_")[0];
    assert.ok(id > "20261108170000000", "after the OPI sitemap migration");
    for (const name of Object.keys(SOURCES)) {
      const fromMigration = metadataOf(MIGRATION, name);
      assert.equal(fromMigration.insertedByMigration, id, name);
      delete fromMigration.insertedByMigration;
      const prefix = (sql) => seedTuple(sql, name).replace(/'\{.*$/s, "");
      if (name in UNBLOCKED) {
        // An unblock migration changed only base_url, blocked, robotsOverride, notes and
        // verification (checked below).
        const strip = ({ notes, verification, blocked, robotsOverride, ...rest }) => rest;
        assert.equal(fromMigration.blocked, UNBLOCKED[name].blocked, name);
        assert.deepEqual(strip(fromMigration), strip(metadataOf(SEED_SQL, name)), name);
        assert.equal(prefix(MIGRATION), prefix(SEED_SQL).replace(SOURCES[name].baseUrl, UNBLOCKED[name].registeredBaseUrl), name);
      } else if (ENABLED.has(name)) {
        // Inserted disabled and pending; the 2026-11-10 enable migration changed only enabled,
        // pendingApproval, notes and verification (checked in enabled-brand-sources-2026-11-10).
        const strip = ({ notes, verification, pendingApproval, ...rest }) => rest;
        assert.deepEqual(strip(fromMigration), strip(metadataOf(SEED_SQL, name)), name);
        assert.equal(prefix(MIGRATION), prefix(SEED_SQL).replace(/\btrue,(\s*)$/, "false,$1"), name);
      } else {
        assert.deepEqual(fromMigration, metadataOf(SEED_SQL, name), name);
        assert.equal(prefix(MIGRATION), prefix(SEED_SQL), name);
      }
      assert.ok(down.includes(`'${name}'`), name);
    }
    assert.match(up, /ON CONFLICT \(name\) DO NOTHING/);
    assert.doesNotMatch(up, /DO UPDATE/);
    assert.match(down, new RegExp(`metadata->>'insertedByMigration' = '${id}'\\s+AND NOT EXISTS`));
  });

  it("ILNP is seeded unblocked but still pending, with robotsOverride and the 2026-11-25 probe", () => {
    const meta = metadataOf(SEED_SQL, "IlnpWooCommerce");
    assert.equal(meta.blocked, undefined);
    assert.equal(meta.pendingApproval, true, "the OK is recorded in the Sources tab, not here");
    assert.equal(meta.permission, undefined, "the migration does not claim the OK");
    assert.match(meta.robotsOverride, /temporarily allowing SwatchWatch/);
    assert.match(meta.notes, /Update 2026-11-25: .*Record OK & turn on/);
    assert.equal(meta.verification.checkedAt, "2026-11-25");
    assert.equal(meta.verification.robotsTxt, "store-api-disallowed");
    assert.equal(meta.verification.products, 745);
  });

  it("the unblock migration touches only a robots-blocked ILNP row, never enables it, and its Down reverts only that row", () => {
    const at = UNBLOCK_MIGRATION.search(/^\s*--[\s-]*down\s+migration/im);
    const up = UNBLOCK_MIGRATION.slice(0, at);
    const down = UNBLOCK_MIGRATION.slice(at);
    const id = UNBLOCK_FILE.split("_")[0];
    assert.ok(id > "20261112030000000", "after the last migration on dev");
    assert.match(up, /WHERE name = 'IlnpWooCommerce'\s+AND metadata->>'blocked' = 'robots'/);
    assert.match(up, /base_url = 'https:\/\/www\.ilnp\.com'/);
    assert.match(up, /\(metadata - 'blocked'\)/);
    assert.match(up, /'robotsOverride', 'The SwatchWatch owner reported on 2026-11-11/);
    assert.doesNotMatch(up, /enabled\s*=|'permission'|pendingApproval/);
    assert.match(down, new RegExp(`WHERE name = 'IlnpWooCommerce'\\s+AND metadata->>'unblockedByMigration' = '${id}'`));
    assert.match(down, /"blocked": "robots"/);
    assert.match(down, /base_url = 'https:\/\/ilnp\.com'/);
    assert.match(down, /- 'robotsOverride'/);
  });

  it("KBShimmer is seeded unblocked but still pending, with no override and the 2026-12-28 probe still refused", () => {
    const meta = metadataOf(SEED_SQL, "KbshimmerWooCommerce");
    assert.equal(meta.blocked, undefined);
    assert.equal(meta.pendingApproval, true);
    assert.equal(meta.permission, undefined, "the migration does not claim an OK");
    assert.equal(meta.robotsOverride, undefined);
    assert.match(meta.notes, /Update 2026-12-28: the known-blocked state was lifted on the owner's instruction/);
    assert.match(meta.notes, /No store OK is recorded by this change\./);
    assert.equal(meta.verification.checkedAt, "2026-12-28");
    assert.equal(meta.verification.storeApi, false);
    assert.equal(meta.verification.cloudflareChallenge, true);
  });

  it("the KBShimmer unblock migration touches only a cloudflare-blocked row, never enables it, and its Down reverts only that row", () => {
    const at = KBS_UNBLOCK_MIGRATION.search(/^\s*--[\s-]*down\s+migration/im);
    const up = KBS_UNBLOCK_MIGRATION.slice(0, at);
    const down = KBS_UNBLOCK_MIGRATION.slice(at);
    const id = KBS_UNBLOCK_FILE.split("_")[0];
    assert.ok(id > "20261227021700000", "after the last migration on dev");
    assert.match(up, /WHERE name = 'KbshimmerWooCommerce'\s+AND metadata->>'blocked' = 'cloudflare'/);
    assert.match(up, /\(metadata - 'blocked'\)/);
    assert.match(up, new RegExp(`'unblockedByMigration', '${id}'`));
    assert.doesNotMatch(up, /enabled\s*=|'permission'|pendingApproval|robotsOverride|base_url\s*=/);
    assert.match(down, new RegExp(`WHERE name = 'KbshimmerWooCommerce'\\s+AND metadata->>'unblockedByMigration' = '${id}'`));
    assert.match(down, /"blocked": "cloudflare"/);
  });
});
