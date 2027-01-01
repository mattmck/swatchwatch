/** Suites that write to Postgres never pick the database by themselves (#1014). */
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

const saved = { DATABASE_URL: process.env.DATABASE_URL, PGDATABASE: process.env.PGDATABASE };
const reset = () => {
  delete process.env.DATABASE_URL;
  delete process.env.PGDATABASE;
};
beforeEach(reset);
after(() => {
  reset();
  for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value;
});

test("no database named: refuses, and says what to set", () => {
  assert.throws(pgConfig, /no database is named.*PGDATABASE/s);
  process.env.PGDATABASE = "";
  assert.throws(pgConfig, /no database is named/);
});

test("PGDATABASE names it", () => {
  process.env.PGDATABASE = "swatchwatch_mine";
  assert.equal(pgConfig().database, "swatchwatch_mine");
});

test("DATABASE_URL names it, and wins", () => {
  process.env.PGDATABASE = "swatchwatch_mine";
  process.env.DATABASE_URL = "postgres://localhost/other";
  assert.equal(pgConfig().connectionString, "postgres://localhost/other");
});
