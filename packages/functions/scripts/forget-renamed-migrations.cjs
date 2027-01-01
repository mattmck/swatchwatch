#!/usr/bin/env node
// Runs before `node-pg-migrate up` (see the `migrate` script in package.json).
//
// node-pg-migrate requires the applied migrations (pgmigrations, ordered by
// run_on) to be an exact prefix of the files on disk. When a migration file is
// renamed so it sorts later, a database that already ran it under the old name
// fails that check. For each rename below, delete the old pgmigrations row so
// node-pg-migrate re-runs the file under its new name. Only list migrations
// that are safe to re-run (every statement idempotent).
const { Client } = require("pg");

const RENAMED_MIGRATIONS = {
  "025_add_color_training_sample": "20261017033500000_add-color-training-sample",
  // Interim name carried by the hex-eval PRs before dev gained later dated migrations.
  "20261016040629000_add-color-training-sample": "20261017033500000_add-color-training-sample",
  // Merged to dev after later-dated migrations had run there, so it could never run in order
  // (Deploy Dev failed from 2026-10-20). Idempotent; forgets it on any local DB that ran the old name.
  "20261019011858000_shade-product-category": "20261022190729000_shade-product-category",
  // The `dev-future` line's migrations, re-stamped after `dev`'s newest for the join (#1190). Only a
  // database that was on that line ran the old names. Every statement can run twice; feature-flags
  // allows the barcode audit actions already, for a database that holds such rows.
  "20261226232106956_feature-flags": "20261231084000000_feature-flags",
  "20261227052801523_manicure-client-request-id": "20261231084001000_manicure-client-request-id",
  "20261227063434526_trending-looks-feature": "20261231084002000_trending-looks-feature",
  "20261227082244000_catalog-offer-declined": "20261231084003000_catalog-offer-declined",
  "20261227093626000_catalog-offer-declined-shade": "20261231084004000_catalog-offer-declined-shade",
  "20261227104919633_inventory-mode": "20261231084005000_inventory-mode",
  "20261227111026000_manicure-look": "20261231084006000_manicure-look",
  "20261227140504028_barcode-corrections": "20261231084007000_barcode-corrections",
  "20261228030000000_shade-vendor-hex-user-source": "20261231084008000_shade-vendor-hex-user-source",
  "20261228230000000_multi-color-feature": "20261231084009000_multi-color-feature",
  "20261228230100000_shade-extra-color": "20261231084010000_shade-extra-color",
  "20261228230200000_shade-extra-color-checked-first": "20261231084011000_shade-extra-color-checked-first",
  "20261229012000000_storage-places": "20261231084012000_storage-places",
  "20261229012100000_storage-places-feature": "20261231084013000_storage-places-feature",
};

// Gone without a new name: the re-stamped barcode-corrections sets the list it set.
const REMOVED_MIGRATIONS = ["20261228231500000_audit-actions-union"];

async function main() {
  // Same connection resolution as node-pg-migrate: DATABASE_URL, else PG* env vars.
  const client = new Client(
    process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {},
  );
  await client.connect();
  try {
    const { rows } = await client.query("SELECT to_regclass('public.pgmigrations') AS t");
    if (!rows[0].t) return;
    for (const [oldName, newName] of Object.entries(RENAMED_MIGRATIONS)) {
      const res = await client.query("DELETE FROM public.pgmigrations WHERE name = $1", [oldName]);
      if (res.rowCount > 0) {
        console.log(`Forgot applied migration ${oldName}; it re-runs as ${newName}.`);
      }
    }
    for (const name of REMOVED_MIGRATIONS) {
      const res = await client.query("DELETE FROM public.pgmigrations WHERE name = $1", [name]);
      if (res.rowCount > 0) console.log(`Forgot applied migration ${name}; its file is gone.`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
