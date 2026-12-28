/**
 * Site email tables (#1081) against a real, migrated Postgres: one welcome per account, the owner's
 * "yes" for the accounts that existed before 2026-12-29, and what an admin account merge does with
 * the two tables. Needs no Functions host. Every case runs in a transaction that is rolled back; it
 * skips without a database unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/site-email.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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

/** Runs `body` with a client inside a transaction that is always rolled back. */
async function rolledBack(t, body) {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch {
    return skipOrFail(t, "the pg module is not installed");
  }
  const client = new Client(pgConfig());
  try {
    await client.connect();
  } catch (error) {
    return skipOrFail(t, `Postgres is not reachable (${error.message})`);
  }
  try {
    await client.query("BEGIN");
    await body(client);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}

async function createUser(client, createdAt = null) {
  const result = await client.query(
    `INSERT INTO app_user (created_at) VALUES (COALESCE($1::timestamptz, now())) RETURNING user_id::int AS id`,
    [createdAt]
  );
  return result.rows[0].id;
}

test("one welcome per account", (t) =>
  rolledBack(t, async (client) => {
    const userId = await createUser(client);
    const insert = () => client.query(`INSERT INTO email_message (user_id, kind) VALUES ($1, 'welcome')`, [userId]);
    await insert();
    await assert.rejects(insert(), { code: "23505" });
  }));

test("the owner's yes covers only accounts from before 2026-12-29", (t) =>
  rolledBack(t, async (client) => {
    const directory = path.join(__dirname, "../migrations");
    const file = fs.readdirSync(directory).find((name) => name.endsWith("_site-email.sql"));
    assert.ok(file, "the site-email migration exists");
    const backfill = fs
      .readFileSync(path.join(directory, file), "utf8")
      .split("-- Down Migration")[0]
      .match(/INSERT INTO user_email_preference[\s\S]*?;/)[0];

    const before = await createUser(client, "2026-12-28T23:59:59Z");
    const after = await createUser(client, "2026-12-29T00:00:00Z");
    const messages = async () => (await client.query(`SELECT count(*)::int AS n FROM email_message`)).rows[0].n;
    const messagesBefore = await messages();
    await client.query(backfill);

    const rows = await client.query(
      `SELECT user_id::int AS "userId", welcome_opt_in AS welcome, newsletter_opt_in AS newsletter,
              source, wording_version AS wording
       FROM user_email_preference WHERE user_id = ANY($1::bigint[])`,
      [[before, after]]
    );
    assert.deepEqual(rows.rows, [
      { userId: before, welcome: true, newsletter: true, source: "owner_set", wording: null },
    ]);
    assert.equal(await messages(), messagesBefore, "the backfill queues no email");
  }));

/** The statements `mergeUsers` runs on the two email tables, then the source account's delete. */
async function mergeEmail(client, sourceUserId, targetUserId) {
  const sql = require("../dist/lib/admin-users");
  await client.query(sql.DELETE_UNSENT_TARGET_EMAIL_SQL, [targetUserId, sourceUserId]);
  await client.query(sql.MOVE_SENT_EMAIL_SQL, [targetUserId, sourceUserId]);
  await client.query(sql.MOVE_EMAIL_PREFERENCE_SQL, [targetUserId, sourceUserId]);
  await client.query(`DELETE FROM app_user WHERE user_id = $1`, [sourceUserId]);
}

const addMessage = (client, userId, kind, status) =>
  client.query(`INSERT INTO email_message (user_id, kind, status) VALUES ($1, $2, $3)`, [userId, kind, status]);

const messagesOf = async (client, userId) =>
  (
    await client.query(`SELECT kind, status FROM email_message WHERE user_id = $1 ORDER BY kind, status`, [userId])
  ).rows.map((row) => `${row.kind}:${row.status}`);

const addPreference = (client, userId, optIn) =>
  client.query(
    `INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source)
     VALUES ($1, $2, $2, 'account_page')`,
    [userId, optIn]
  );

const preferenceOf = async (client, userId) =>
  (
    await client.query(
      `SELECT newsletter_opt_in AS "optIn", unsubscribe_token AS token FROM user_email_preference WHERE user_id = $1`,
      [userId]
    )
  ).rows[0];

test("merge: the target keeps its own preference", (t) =>
  rolledBack(t, async (client) => {
    const source = await createUser(client);
    const target = await createUser(client);
    await addPreference(client, source, true);
    await addPreference(client, target, false);
    const kept = await preferenceOf(client, target);
    await mergeEmail(client, source, target);
    assert.deepEqual(await preferenceOf(client, target), kept);
  }));

test("merge: a target without a preference takes the source's, unsubscribe token included", (t) =>
  rolledBack(t, async (client) => {
    const source = await createUser(client);
    const target = await createUser(client);
    await addPreference(client, source, false);
    const moved = await preferenceOf(client, source);
    await mergeEmail(client, source, target);
    assert.deepEqual(await preferenceOf(client, target), moved);
  }));

test("merge: a sent welcome moves and the target is never welcomed again; unsent source email goes", (t) =>
  rolledBack(t, async (client) => {
    const source = await createUser(client);
    const target = await createUser(client);
    await addMessage(client, source, "welcome", "sent");
    await addMessage(client, source, "news", "pending");
    await mergeEmail(client, source, target);
    assert.deepEqual(await messagesOf(client, source), []);
    assert.deepEqual(await messagesOf(client, target), ["welcome:sent"]);
    await assert.rejects(addMessage(client, target, "welcome", "pending"), { code: "23505" });
  }));

test("merge: a pending, cancelled or failed source welcome never blocks the target's", async (t) => {
  for (const status of ["pending", "cancelled", "failed"]) {
    await rolledBack(t, async (client) => {
      const source = await createUser(client);
      const target = await createUser(client);
      await addMessage(client, source, "welcome", status);
      await mergeEmail(client, source, target);
      assert.deepEqual(await messagesOf(client, target), [], status);
      await addMessage(client, target, "welcome", "pending");
    });
  }
});

test("merge: a sent source welcome replaces a target welcome that was not sent", async (t) => {
  for (const status of ["pending", "cancelled", "failed"]) {
    await rolledBack(t, async (client) => {
      const source = await createUser(client);
      const target = await createUser(client);
      await addMessage(client, source, "welcome", "sent");
      await addMessage(client, target, "welcome", status);
      await mergeEmail(client, source, target);
      assert.deepEqual(await messagesOf(client, target), ["welcome:sent"], status);
    });
  }
});

/** The id of the account's one email row. */
const messageId = async (client, userId) => {
  const { rows } = await client.query(`SELECT email_message_id AS id FROM email_message WHERE user_id = $1`, [userId]);
  assert.equal(rows.length, 1);
  return rows[0].id;
};

test("merge: with both welcomes sent the target keeps its own", (t) =>
  rolledBack(t, async (client) => {
    const source = await createUser(client);
    const target = await createUser(client);
    await addMessage(client, source, "welcome", "sent");
    await addMessage(client, target, "welcome", "sent");
    const own = await messageId(client, target);
    await mergeEmail(client, source, target);
    assert.equal(await messageId(client, target), own);
  }));

test("merge: with both welcomes pending only the target's is left", (t) =>
  rolledBack(t, async (client) => {
    const source = await createUser(client);
    const target = await createUser(client);
    await addMessage(client, source, "welcome", "pending");
    await addMessage(client, target, "welcome", "pending");
    const own = await messageId(client, target);
    await mergeEmail(client, source, target);
    assert.equal(await messageId(client, target), own);
    assert.deepEqual(await messagesOf(client, target), ["welcome:pending"]);
    assert.deepEqual(await messagesOf(client, source), []);
  }));
