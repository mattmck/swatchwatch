/**
 * Site email tables (#1081) against a real, migrated Postgres: one welcome per account, the owner's
 * "yes" for the accounts that existed before 2026-12-29, saving a choice, sending, and what an admin
 * account merge does with the two tables. Needs no Functions host. Every case runs in a transaction
 * that is rolled back or on tables of its own; it skips without a database unless E2E_REQUIRE_HOST=true.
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

// On tables of its own: the backfill writes a row for every account, those of other suites included.
test("the owner's yes covers only accounts from before 2026-12-29", (t) =>
  ownTables(t, async (client) => {
    const directory = path.join(__dirname, "../migrations");
    const file = fs.readdirSync(directory).find((name) => name.endsWith("_site-email.sql"));
    assert.ok(file, "the site-email migration exists");
    const backfill = fs
      .readFileSync(path.join(directory, file), "utf8")
      .split("-- Down Migration")[0]
      .match(/INSERT INTO user_email_preference[\s\S]*?;/)[0];

    const before = await createUser(client, "2026-12-28T23:59:59Z");
    const after = await createUser(client, "2026-12-29T00:00:00Z");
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
    const queued = await client.query(`SELECT count(*)::int AS n FROM email_message WHERE user_id = ANY($1::bigint[])`, [
      [before, after],
    ]);
    assert.equal(queued.rows[0].n, 0, "the backfill queues no email");
  }));

test("unsubscribe: both choices off for that account only, and the consent record is kept", (t) =>
  rolledBack(t, async (client) => {
    const { UNSUBSCRIBE_SQL } = require("../dist/functions/email-unsubscribe");
    const agreed = async () => {
      const userId = await createUser(client);
      const { rows } = await client.query(
        `INSERT INTO user_email_preference
           (user_id, welcome_opt_in, newsletter_opt_in, source, wording_version, decided_at, updated_at)
         VALUES ($1, true, true, 'first_sign_in', 'v1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')
         RETURNING unsubscribe_token AS token`,
        [userId]
      );
      return { userId, token: rows[0].token };
    };
    const rowOf = async ({ userId }) =>
      (await client.query(`SELECT * FROM user_email_preference WHERE user_id = $1`, [userId])).rows[0];
    const person = await agreed();
    const other = await agreed();
    const before = await rowOf(person);
    const otherBefore = await rowOf(other);

    assert.equal((await client.query(UNSUBSCRIBE_SQL, [person.token])).rowCount, 1);
    const after = await rowOf(person);
    assert.ok(after.updated_at > before.updated_at);
    assert.deepEqual(after, {
      ...before,
      welcome_opt_in: false,
      newsletter_opt_in: false,
      source: "unsubscribe",
      updated_at: after.updated_at,
    });

    assert.equal((await client.query(UNSUBSCRIBE_SQL, [person.token])).rowCount, 1, "a repeat finds the row");
    assert.equal((await client.query(UNSUBSCRIBE_SQL, ["0".repeat(32)])).rowCount, 0);
    assert.deepEqual(await rowOf(other), otherBefore);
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

/**
 * Runs `body` with a pool whose email and account tables are empty copies in a schema of their own:
 * the sender takes any due row and needs committed rows and two connections, so on the real tables it
 * would take other suites' rows.
 */
async function ownTables(t, body) {
  let Pool;
  try {
    ({ Pool } = require("pg"));
  } catch {
    return skipOrFail(t, "the pg module is not installed");
  }
  const schema = `site_email_test_${process.pid}_${Date.now()}`;
  const pool = new Pool({ ...pgConfig(), max: 4, options: `-c search_path=${schema}` });
  try {
    try {
      await pool.query("SELECT 1");
    } catch (error) {
      return skipOrFail(t, `Postgres is not reachable (${error.message})`);
    }
    try {
      await pool.query(`CREATE SCHEMA ${schema}`);
      for (const table of ["app_user", "user_email_preference", "beta_invitation", "email_message"]) {
        await pool.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
      }
      await body(pool);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    }
  } finally {
    await pool.end();
  }
}

/** The send-once key of a stored row. */
const keyOf = async (pool, id) => `test/welcome/${id}/${(await messageRow(pool, id)).created_at.getTime()}`;

/** An account that said yes, with a welcome waiting. Returns the email row's id. */
async function queueWelcome(pool, name) {
  const { rows } = await pool.query(
    `INSERT INTO app_user (email, display_name) VALUES ($1, $1) RETURNING user_id AS id`,
    [name]
  );
  await addPreference(pool, rows[0].id, true);
  await addMessage(pool, rows[0].id, "welcome", "pending");
  return messageId(pool, rows[0].id);
}

const messageRow = async (pool, id) =>
  (await pool.query(`SELECT * FROM email_message WHERE email_message_id = $1`, [id])).rows[0];

const senderDeps = (query, send) => ({
  query,
  send,
  now: () => new Date(),
  config: {
    from: "SwatchWatch <hello@example.test>",
    webUrl: "https://web.test",
    apiUrl: "https://api.test",
    environment: "test",
    subjectPrefix: "",
  },
});

test("sender: two runs at once send each row once", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push(await queueWelcome(pool, `person-${i}`));
    const query = (text, params) => pool.query(text, params);
    const keys = [];
    const send = async (message) => {
      keys.push(message.idempotencyKey);
      return { outcome: "sent", providerId: "re_1" };
    };
    const runs = await Promise.all([runEmailSender(senderDeps(query, send)), runEmailSender(senderDeps(query, send))]);
    assert.deepEqual(keys.sort(), (await Promise.all(ids.map((id) => keyOf(pool, id)))).sort());
    assert.equal(runs[0].sent + runs[1].sent, 5);

    // A run that starts while another is still talking to Resend finds nothing to do.
    const late = await queueWelcome(pool, "late");
    let during;
    await runEmailSender(
      senderDeps(query, async () => {
        during = await runEmailSender(senderDeps(query, () => assert.fail("sent twice")));
        return { outcome: "sent", providerId: "re_2" };
      })
    );
    assert.deepEqual(during, { sent: 0, cancelled: 0, failed: 0, waiting: 0, problems: [] });
    const row = await messageRow(pool, late);
    assert.deepEqual([row.status, row.provider_id, row.attempts], ["sent", "re_2", 1]);
    assert.ok(row.finished_at);
  }));

test("sender: an unsubscribe after the account was read still stops the email, except an important one", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const { EMAIL_KINDS } = require("../dist/lib/email/kinds");
    const id = await queueWelcome(pool, "ann");
    let unsubscribe = true;
    const query = async (text, params) => {
      const result = await pool.query(text, params);
      if (unsubscribe && /^\s*SELECT COALESCE\(u\.email/.test(text)) {
        unsubscribe = false;
        await pool.query("UPDATE user_email_preference SET welcome_opt_in = false, newsletter_opt_in = false");
      }
      return result;
    };
    const first = await runEmailSender(senderDeps(query, () => assert.fail("sent after an unsubscribe")));
    assert.deepEqual(first.problems, []);
    const due = () => pool.query("UPDATE email_message SET next_attempt_at = now() WHERE email_message_id = $1", [id]);
    const waiting = await messageRow(pool, id);
    assert.deepEqual([waiting.status, waiting.first_unclear_at], ["pending", null]);
    await due();
    assert.equal((await runEmailSender(senderDeps(query, () => assert.fail("sent after an unsubscribe")))).cancelled, 1);

    await pool.query("UPDATE email_message SET status = 'pending', kind = 'notice' WHERE email_message_id = $1", [id]);
    await due();
    const kinds = { notice: { ...EMAIL_KINDS.welcome, group: "important" } };
    const send = async () => ({ outcome: "sent", providerId: "re_1" });
    assert.equal((await runEmailSender({ ...senderDeps(query, send), kinds })).sent, 1);
  }));

test("sender: an invite goes to an address without an account, with no unsubscribe link; removing it cancels", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const { addInvitations, resendInvitation, removeInvitation } = require("../dist/lib/invitations");
    process.env.EMAIL_ENABLED = "true";
    try {
      const messages = [];
      const run = () =>
        runEmailSender(
          senderDeps((text, params) => pool.query(text, params), async (message) => {
            messages.push(message);
            return { outcome: "sent", providerId: "re_1" };
          })
        );
      await addInvitations(pool, ["ann@example.test", "bo@example.test"], null);
      const { rows } = await pool.query(`SELECT beta_invitation_id AS id FROM beta_invitation ORDER BY email`);
      const [ann, bo] = rows.map((row) => Number(row.id));
      assert.equal(await removeInvitation(pool, bo), true);
      // The copied tables carry no foreign keys, so the cascade is done by hand here.
      await pool.query(`DELETE FROM email_message WHERE beta_invitation_id = $1`, [bo]);
      assert.equal(await resendInvitation(pool, ann), "waiting");
      assert.equal((await run()).sent, 1);
      assert.deepEqual(messages.map(({ to, headers }) => ({ to, headers })), [{ to: "ann@example.test", headers: {} }]);
      assert.match(messages[0].text, /https:\/\/web\.test\/join\//);
      assert.equal(await resendInvitation(pool, ann), "queued");
      assert.equal((await run()).sent, 1);
      assert.equal(messages.length, 2);
      assert.notEqual(messages[0].idempotencyKey, messages[1].idempotencyKey);
    } finally {
      delete process.env.EMAIL_ENABLED;
    }
  }));

test("sender: when recording a send fails, the next run uses the same key and still knows when it began", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const id = await queueWelcome(pool, "ann");
    const keys = [];
    const send = async (message) => {
      keys.push(message.idempotencyKey);
      return { outcome: "sent", providerId: "re_1" };
    };
    const failing = async (text, params) => {
      if (params?.includes("sent")) throw new Error("connection lost");
      return pool.query(text, params);
    };
    const first = await runEmailSender(senderDeps(failing, send));
    assert.equal(first.sent, 0);
    assert.equal(first.problems.length, 1);
    const between = await messageRow(pool, id);
    assert.equal(between.status, "pending");
    assert.ok(between.first_unclear_at, "so it is never sent again once Resend forgets the key");
    assert.ok(between.next_attempt_at > new Date(Date.now() + 9 * 60_000), "held for 10 minutes");

    await pool.query(`UPDATE email_message SET next_attempt_at = now()`);
    const second = await runEmailSender(senderDeps((text, params) => pool.query(text, params), send));
    assert.equal(second.sent, 1);
    const key = await keyOf(pool, id);
    assert.deepEqual(keys, [key, key]);
    assert.equal((await messageRow(pool, id)).status, "sent");
  }));

test("sender: takes at most 20 due rows, and records unclear, over-limit and refused answers", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const query = (text, params) => pool.query(text, params);
    const once = async (result) => {
      const id = await queueWelcome(pool, "ann");
      await runEmailSender(senderDeps(query, async () => result));
      return messageRow(pool, id);
    };
    const minutesAhead = (row) => Math.round((row.next_attempt_at - Date.now()) / 60_000);

    const unclear = await once({ outcome: "unclear", code: "timeout" });
    assert.deepEqual([unclear.status, unclear.error_code, minutesAhead(unclear)], ["pending", "timeout", 5]);
    assert.ok(unclear.first_unclear_at);
    const limited = await once({ outcome: "over_limit", code: "http_429" });
    assert.deepEqual([limited.status, limited.first_unclear_at, minutesAhead(limited)], ["pending", null, 60]);
    const refused = await once({ outcome: "refused", code: "http_422" });
    assert.deepEqual([refused.status, refused.error_code], ["failed", "http_422"]);

    for (let i = 0; i < 21; i += 1) await queueWelcome(pool, `person-${i}`);
    const { sent } = await runEmailSender(senderDeps(query, async () => ({ outcome: "sent", providerId: null })));
    assert.equal(sent, 20);
  }));

test("sender: an outcome never overwrites a row that changed during the send", (t) =>
  ownTables(t, async (pool) => {
    const { runEmailSender } = require("../dist/lib/email/sender");
    const id = await queueWelcome(pool, "ann");
    await runEmailSender(
      senderDeps(
        (text, params) => pool.query(text, params),
        async () => {
          await pool.query(`UPDATE email_message SET status = 'cancelled' WHERE email_message_id = $1`, [id]);
          return { outcome: "unclear", code: "timeout" };
        }
      )
    );
    assert.equal((await messageRow(pool, id)).status, "cancelled");
  }));

const choice = (optIn, source = "first_sign_in", wordingVersion = "v1") => ({
  preferences: { welcome: optIn, newsletter: optIn },
  source,
  wordingVersion,
});

/** An account that qualifies for a welcome, unless `overrides` says otherwise. */
async function newAccount(client, { email = "ann@example.test", age = "0 days", suspended = false } = {}) {
  const { rows } = await client.query(
    `INSERT INTO app_user (email, created_at, suspended_at)
     VALUES ($1, now() - $2::interval, CASE WHEN $3 THEN now() END) RETURNING user_id::int AS id`,
    [email && `${process.pid}-${Date.now()}-${Math.random()}-${email}`, age, suspended]
  );
  return rows[0].id;
}

test("choice: a first yes at first sign-in queues one welcome and records what was asked", (t) =>
  rolledBack(t, async (client) => {
    const { saveEmailChoice } = require("../dist/lib/email/preferences");
    const userId = await newAccount(client, { age: "6 days 23 hours" });
    const saved = await saveEmailChoice(client, userId, {
      ...choice(true),
      preferences: { welcome: true, newsletter: false },
    });
    assert.deepEqual(saved, { welcomeQueued: true });
    assert.deepEqual(await messagesOf(client, userId), ["welcome:pending"]);
    const { rows } = await client.query(
      `SELECT welcome_opt_in, newsletter_opt_in, source, wording_version FROM user_email_preference WHERE user_id = $1`,
      [userId]
    );
    assert.deepEqual(rows, [
      { welcome_opt_in: true, newsletter_opt_in: false, source: "first_sign_in", wording_version: "v1" },
    ]);
  }));

test("choice: no welcome for a no, the account page, an old, suspended or addressless account", (t) =>
  rolledBack(t, async (client) => {
    const { saveEmailChoice } = require("../dist/lib/email/preferences");
    const cases = {
      "a no": [{}, choice(false)],
      "only the newsletter": [{}, { ...choice(true), preferences: { welcome: false, newsletter: true } }],
      "the account page": [{}, choice(true, "account_page")],
      "8 days old": [{ age: "8 days" }, choice(true)],
      "no stored email": [{ email: null }, choice(true)],
      suspended: [{ suspended: true }, choice(true)],
    };
    for (const [name, [account, made]] of Object.entries(cases)) {
      const userId = await newAccount(client, account);
      assert.deepEqual(await saveEmailChoice(client, userId, made), { welcomeQueued: false }, name);
      assert.deepEqual(await messagesOf(client, userId), [], name);
      assert.ok(await preferenceOf(client, userId), `${name}: the choice itself is kept`);
    }
  }));

test("choice: a later yes changes the record and never queues a welcome", (t) =>
  rolledBack(t, async (client) => {
    const { saveEmailChoice } = require("../dist/lib/email/preferences");
    const rowOf = async (userId) =>
      (await client.query(`SELECT * FROM user_email_preference WHERE user_id = $1`, [userId])).rows[0];
    const other = await newAccount(client);
    await addPreference(client, other, false);
    const otherBefore = await rowOf(other);

    const userId = await newAccount(client);
    await saveEmailChoice(client, userId, choice(false));
    await client.query(
      `UPDATE user_email_preference SET decided_at = '2026-12-01', updated_at = '2026-12-01' WHERE user_id = $1`,
      [userId]
    );
    const before = await rowOf(userId);
    for (const source of ["account_page", "first_sign_in"]) {
      assert.deepEqual(await saveEmailChoice(client, userId, choice(true, source, "v2")), { welcomeQueued: false });
      const after = await rowOf(userId);
      assert.ok(after.updated_at > before.updated_at);
      assert.deepEqual(after, {
        ...before,
        welcome_opt_in: true,
        newsletter_opt_in: true,
        source,
        wording_version: "v2",
        updated_at: after.updated_at,
      });
    }
    assert.deepEqual(await messagesOf(client, userId), []);
    assert.deepEqual(await rowOf(other), otherBefore);
  }));

test("choice: with email off a no reaches a stored choice only, and nothing is turned on or queued", (t) =>
  rolledBack(t, async (client) => {
    const { turnOffEmailChoices } = require("../dist/lib/email/preferences");
    const rowOf = async (userId) =>
      (await client.query(`SELECT * FROM user_email_preference WHERE user_id = $1`, [userId])).rows[0];
    const other = await newAccount(client);
    await addPreference(client, other, true);
    const otherBefore = await rowOf(other);
    const userId = await newAccount(client);
    await turnOffEmailChoices(client, userId, choice(false));
    assert.equal(await rowOf(userId), undefined, "no choice is made up");

    await client.query(
      `INSERT INTO user_email_preference
         (user_id, welcome_opt_in, newsletter_opt_in, source, wording_version, decided_at, updated_at)
       VALUES ($1, true, false, 'first_sign_in', 'v1', '2026-12-01', '2026-12-01')`,
      [userId]
    );
    const before = await rowOf(userId);
    await turnOffEmailChoices(client, userId, {
      ...choice(true, "account_page", "v2"),
      preferences: { welcome: false, newsletter: true },
    });
    const after = await rowOf(userId);
    assert.ok(after.updated_at > before.updated_at);
    assert.deepEqual(after, {
      ...before,
      welcome_opt_in: false,
      source: "account_page",
      wording_version: "v2",
      updated_at: after.updated_at,
    });
    assert.deepEqual(await messagesOf(client, userId), []);
    assert.deepEqual(await rowOf(other), otherBefore);
  }));

test("choice: an account the owner opted in gets no welcome", (t) =>
  rolledBack(t, async (client) => {
    const { saveEmailChoice } = require("../dist/lib/email/preferences");
    const userId = await newAccount(client);
    await client.query(
      `INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source) VALUES ($1, true, true, 'owner_set')`,
      [userId]
    );
    assert.deepEqual(await saveEmailChoice(client, userId, choice(true)), { welcomeQueued: false });
    assert.deepEqual(await messagesOf(client, userId), []);
  }));

test("choice: two at once leave one record and one welcome", (t) =>
  ownTables(t, async (pool) => {
    const { saveEmailChoice } = require("../dist/lib/email/preferences");
    for (let round = 0; round < 5; round += 1) {
      const userId = await newAccount(pool);
      const save = async () => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const saved = await saveEmailChoice(client, userId, choice(true));
          await client.query("COMMIT");
          return saved.welcomeQueued;
        } finally {
          client.release();
        }
      };
      assert.deepEqual((await Promise.all([save(), save()])).sort(), [false, true]);
      assert.deepEqual(await messagesOf(pool, userId), ["welcome:pending"]);
      assert.ok(await preferenceOf(pool, userId));
    }
  }));

test("choice: without the tables nothing is saved and the transaction still works", (t) =>
  rolledBack(t, async (client) => {
    const { saveEmailChoice, turnOffEmailChoices } = require("../dist/lib/email/preferences");
    // Out of sight rather than dropped: dropping the shared tables would lock out the other suites.
    await client.query("SET LOCAL search_path = pg_catalog");
    assert.deepEqual(await saveEmailChoice(client, 1, choice(true)), { welcomeQueued: false });
    await turnOffEmailChoices(client, 1, choice(false));
    assert.equal((await client.query("SELECT 1 AS one")).rows[0].one, 1);
  }));
