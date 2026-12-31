#!/usr/bin/env node
// Switches on the features the tests were written with: the state the feature seeds left before
// 20261231084014000_features-off turned every row off (#1190). For a test database only (CI runs it
// after `npm run migrate`); a real environment is switched at /admin?tab=features.
//
// The database is named in the environment, as for the e2e tests: DATABASE_URL, else PGDATABASE with the
// other PG* variables. local.settings.json is not read, so this never lands in the database you develop on.
const { Client } = require("pg");

/** Off in the seeds too: each has tests that switch it on for themselves. */
const STAY_OFF = ["inventoryMode", "multiColor", "storagePlaces"];

async function main() {
  if (!process.env.DATABASE_URL && !process.env.PGDATABASE) {
    throw new Error("No database is named. Set PGDATABASE (or DATABASE_URL) to the test database.");
  }
  const client = new Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});
  await client.connect();
  try {
    const { rows } = await client.query(
      `UPDATE feature_flag SET enabled = true, updated_at = now()
       WHERE NOT enabled AND name <> ALL($1::text[])
       RETURNING name`,
      [STAY_OFF]
    );
    console.log(rows.length ? `Switched on: ${rows.map((row) => row.name).sort().join(", ")}.` : "Nothing to switch on.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
