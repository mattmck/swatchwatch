/** Unit tests for lib/email/sender and the email-sender timer (#1081). Never contacts Resend. */
const { describe, it, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");

const telemetry = require("../dist/lib/telemetry");
const events = [];
mock.method(telemetry, "trackEvent", (name, properties) => events.push({ name, properties }));

const { sendWithResend } = require("../dist/lib/email/resend");
const { runEmailSender } = require("../dist/lib/email/sender");
const { emailSenderTimer } = require("../dist/functions/email-sender");

const NOW = new Date("2027-01-10T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms) => new Date(NOW.getTime() - ms);
const inMinutes = (minutes) => new Date(NOW.getTime() + minutes * MINUTE);

const CONFIG = {
  from: "SwatchWatch <hello@example.test>",
  webUrl: "https://web.test/",
  apiUrl: "https://api.test",
  environment: "dev",
  subjectPrefix: "[dev] ",
};
const TOKEN = "to/ken+1";

const row = (overrides = {}) => ({ id: "7", kind: "welcome", firstUnclearAt: null, createdAt: ago(MINUTE), ...overrides });
const account = (overrides = {}) => ({
  email: "ann@example.test",
  displayName: "Ann",
  suspended: false,
  welcomeOptIn: true,
  newsletterOptIn: false,
  unsubscribeToken: TOKEN,
  ...overrides,
});

/**
 * Stands in for the four statements the sender runs. The real SQL is covered by site-email.e2e.
 * `accounts` maps a row id to its account; a missing entry means the row is no longer pending.
 * `changed` says from which update on ("start" or "record") the row is no longer pending.
 */
function fakeDb(rows, accounts, { failRecord, changed } = {}) {
  const records = {};
  const started = [];
  const query = async (text, params) => {
    if (/attempts = attempts \+ 1/.test(text)) return { rows, rowCount: rows.length };
    const [id] = params;
    if (/^\s*SELECT/.test(text)) {
      const found = accounts[id] ? [accounts[id]] : [];
      return { rows: found, rowCount: found.length };
    }
    assert.match(text, /WHERE email_message_id = \$1 AND status = 'pending'/);
    if (/COALESCE\(first_unclear_at/.test(text)) {
      if (changed === "start") return { rows: [], rowCount: 0 };
      started.push(id);
      return { rows: [], rowCount: 1 };
    }
    if (failRecord) throw failRecord;
    if (changed) return { rows: [], rowCount: 0 };
    const [, status, firstUnclearAt, nextAttemptAt, providerId, errorCode, finishedAt] = params;
    records[id] = { status, firstUnclearAt, nextAttemptAt, providerId, errorCode, finishedAt };
    return { rows: [], rowCount: 1 };
  };
  return { query, records, started };
}

/** One run over `rows`, each with the same account unless `accounts` is given. */
async function run({ rows = [row()], accounts, result = { outcome: "sent", providerId: "re_1" }, failRecord, changed, kinds } = {}) {
  const db = fakeDb(rows, accounts ?? Object.fromEntries(rows.map(({ id }) => [id, account()])), { failRecord, changed });
  const messages = [];
  const unmarked = [];
  const report = await runEmailSender({
    query: db.query,
    send: async (message) => {
      messages.push(message);
      const id = message.idempotencyKey.split("/")[2];
      if (!db.started.includes(id)) unmarked.push(id);
      return typeof result === "function" ? result(message) : result;
    },
    now: () => NOW,
    config: CONFIG,
    kinds,
  });
  assert.deepEqual(unmarked, [], "every row is marked as under way before its call");
  for (const problem of report.problems) {
    assert.doesNotMatch(problem, /@/);
    assert.ok(!problem.includes(TOKEN));
  }
  return { ...db, messages, report };
}

const counts = ({ sent, cancelled, failed, waiting }) => ({ sent, cancelled, failed, waiting });

beforeEach(() => {
  events.length = 0;
});

describe("runEmailSender", () => {
  it("sends to the account's current address with the send-once key", async () => {
    const { messages, records, report } = await run();
    assert.equal(messages.length, 1);
    const [message] = messages;
    assert.equal(message.to, "ann@example.test");
    assert.equal(message.from, CONFIG.from);
    assert.equal(message.idempotencyKey, `dev/welcome/7/${ago(MINUTE).getTime()}`);
    assert.equal(message.subject, "[dev] Welcome to SwatchWatch");
    assert.match(message.text, /Hi Ann,/);
    assert.ok(message.text.includes("https://web.test/unsubscribe/?token=to%2Fken%2B1"));
    assert.deepEqual(message.headers, {
      "List-Unsubscribe": "<https://api.test/api/email/unsubscribe?token=to%2Fken%2B1>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    assert.equal(records["7"].status, "sent");
    assert.equal(records["7"].providerId, "re_1");
    assert.deepEqual(records["7"].finishedAt, NOW);
    assert.deepEqual(counts(report), { sent: 1, cancelled: 0, failed: 0, waiting: 0 });
    assert.deepEqual(report.problems, []);
    assert.deepEqual(events, [{ name: "email.sent", properties: { kind: "welcome", code: undefined } }]);
  });

  it("never reuses a key for another row with the same id, as after a restore", async () => {
    const keys = [];
    for (const createdAt of [ago(HOUR), ago(HOUR), ago(HOUR - 1)]) {
      keys.push((await run({ rows: [row({ createdAt })] })).messages[0].idempotencyKey);
    }
    assert.equal(keys[0], keys[1], "a retry of one row keeps its key");
    assert.notEqual(keys[0], keys[2]);
  });

  const cancelled = {
    suspended: [account({ suspended: true }), "suspended"],
    "without an email": [account({ email: null }), "no_email"],
    "with a blank email": [account({ email: "  " }), "no_email"],
    "without a preference": [
      account({ welcomeOptIn: null, newsletterOptIn: null, unsubscribeToken: null }),
      "opted_out",
    ],
    "that said no": [account({ welcomeOptIn: false, newsletterOptIn: true }), "opted_out"],
  };
  for (const [name, [who, code]] of Object.entries(cancelled)) {
    it(`cancels for an account ${name}`, async () => {
      const { messages, records, report } = await run({ accounts: { 7: who } });
      assert.equal(messages.length, 0);
      assert.equal(records["7"].status, "cancelled");
      assert.equal(records["7"].errorCode, code);
      assert.deepEqual(counts(report), { sent: 0, cancelled: 1, failed: 0, waiting: 0 });
      assert.deepEqual(report.problems, []);
      assert.deepEqual(events, [{ name: "email.cancelled", properties: { kind: "welcome", code } }]);
    });
  }

  it("skips a row that was merged away or deleted since the claim", async () => {
    const { messages, records, report } = await run({ accounts: {} });
    assert.equal(messages.length, 0);
    assert.deepEqual(records, {});
    assert.deepEqual(counts(report), { sent: 0, cancelled: 0, failed: 0, waiting: 0 });
  });

  it("does not send a row that changed after the account check", async () => {
    const { messages, records, report } = await run({ changed: "start" });
    assert.equal(messages.length, 0);
    assert.deepEqual(records, {});
    assert.deepEqual(report, { sent: 0, cancelled: 0, failed: 0, waiting: 0, problems: [] });
    assert.deepEqual(events, []);
  });

  it("does not count or report an outcome for a row that is no longer pending", async () => {
    const nothing = { sent: 0, cancelled: 0, failed: 0, waiting: 0, problems: [] };
    const cancelled = await run({ accounts: { 7: account({ suspended: true }) }, changed: "record" });
    assert.deepEqual(cancelled.report, nothing);
    const failed = await run({ result: { outcome: "refused", code: "http_422" }, changed: "record" });
    assert.deepEqual(failed.report, nothing);
    assert.deepEqual(events, []);
  });

  it("still counts an email that went out for a row that changed during the send", async () => {
    const { report } = await run({ changed: "record" });
    assert.deepEqual(report, { sent: 1, cancelled: 0, failed: 0, waiting: 0, problems: [] });
  });

  describe("groups", () => {
    const seen = [];
    const kind = (group) => ({
      group,
      build: (context) => {
        seen.push(context);
        return { subject: "S", html: "<p>S</p>", text: "S" };
      },
    });
    const kinds = { notice: kind("important"), news: kind("newsletter") };
    const none = { welcomeOptIn: null, newsletterOptIn: null, unsubscribeToken: null };

    it("important needs no choice and carries no unsubscribe", async () => {
      seen.length = 0;
      for (const who of [account(none), account({ welcomeOptIn: false })]) {
        const { messages } = await run({ rows: [row({ kind: "notice" })], accounts: { 7: who }, kinds });
        assert.equal(messages.length, 1);
        assert.deepEqual(messages[0].headers, {});
        assert.equal(messages[0].idempotencyKey, `dev/notice/7/${ago(MINUTE).getTime()}`);
      }
      assert.deepEqual(seen.map((context) => context.unsubscribeUrl), [null, null]);
    });

    it("important is still cancelled for a suspended account or one without an email", async () => {
      for (const who of [account({ suspended: true }), account({ email: null })]) {
        const { messages, report } = await run({ rows: [row({ kind: "notice" })], accounts: { 7: who }, kinds });
        assert.equal(messages.length, 0);
        assert.equal(report.cancelled, 1);
      }
    });

    it("a newsletter goes by its own choice", async () => {
      const news = [row({ kind: "news" })];
      const no = await run({ rows: news, accounts: { 7: account() }, kinds });
      assert.equal(no.report.cancelled, 1);
      const yes = await run({ rows: news, accounts: { 7: account({ welcomeOptIn: false, newsletterOptIn: true }) }, kinds });
      assert.equal(yes.report.sent, 1);
    });

    it("a kind the code does not know fails", async () => {
      const { messages, records, report } = await run({ rows: [row({ kind: "gone" })] });
      assert.equal(messages.length, 0);
      assert.equal(records["7"].status, "failed");
      assert.equal(records["7"].errorCode, "unknown_kind");
      assert.equal(report.problems.length, 1);
    });
  });

  describe("unclear", () => {
    const result = { outcome: "unclear", code: "timeout" };

    it("waits 5, 15, 60, then 180 minutes, and keeps the first time", async () => {
      const steps = [
        [null, 5],
        [ago(5 * MINUTE), 15],
        [ago(20 * MINUTE), 60],
        [ago(80 * MINUTE), 180],
        [ago(260 * MINUTE), 180],
      ];
      for (const [firstUnclearAt, minutes] of steps) {
        const { records, report } = await run({ rows: [row({ firstUnclearAt })], result });
        assert.deepEqual(records["7"], {
          status: "pending",
          firstUnclearAt: firstUnclearAt ?? NOW,
          nextAttemptAt: inMinutes(minutes),
          providerId: null,
          errorCode: "timeout",
          finishedAt: null,
        });
        assert.deepEqual(counts(report), { sent: 0, cancelled: 0, failed: 0, waiting: 1 });
        assert.deepEqual(report.problems, []);
      }
      assert.deepEqual(events, []);
    });

    it("fails 20 hours after the first one, without another send", async () => {
      const last = await run({ rows: [row({ firstUnclearAt: ago(20 * HOUR - 1) })], result });
      assert.equal(last.messages.length, 1);
      const { messages, records, report } = await run({ rows: [row({ firstUnclearAt: ago(20 * HOUR) })], result });
      assert.equal(messages.length, 0);
      assert.equal(records["7"].status, "failed");
      assert.equal(records["7"].errorCode, "unclear");
      assert.equal(report.failed, 1);
      assert.equal(report.problems.length, 1);
      assert.deepEqual(events, [{ name: "email.failed", properties: { kind: "welcome", code: "unclear" } }]);
    });
  });

  const limits = { daily_quota_exceeded: 60, monthly_quota_exceeded: 60, http_429: 60, rate_limit_exceeded: 5 };
  for (const [code, minutes] of Object.entries(limits)) {
    it(`${code} stops the batch without a problem; the row waits ${minutes} minutes`, async () => {
      const { messages, records, report } = await run({
        rows: [row(), row({ id: "8" })],
        result: { outcome: "over_limit", code },
      });
      assert.equal(messages.length, 1);
      assert.equal(records["7"].status, "pending");
      assert.equal(records["7"].errorCode, code);
      assert.deepEqual(records["7"].nextAttemptAt, inMinutes(minutes));
      assert.equal(records["7"].firstUnclearAt, null, "nothing was sent, so the 20 hours do not start");
      assert.equal(records["8"], undefined);
      assert.deepEqual(report, { sent: 0, cancelled: 0, failed: 0, waiting: 2, problems: [] });
      assert.deepEqual(events, []);
    });
  }

  it("over the limit keeps an earlier unclear time", async () => {
    const firstUnclearAt = ago(HOUR);
    const { records } = await run({
      rows: [row({ firstUnclearAt })],
      result: { outcome: "over_limit", code: "rate_limit_exceeded" },
    });
    assert.deepEqual(records["7"].firstUnclearAt, firstUnclearAt);
  });

  it("expires after 3 days without a send", async () => {
    const young = await run({ rows: [row({ createdAt: ago(3 * DAY - 1) })] });
    assert.equal(young.messages.length, 1);
    const { messages, records, report } = await run({ rows: [row({ createdAt: ago(3 * DAY) })] });
    assert.equal(messages.length, 0);
    assert.equal(records["7"].status, "failed");
    assert.equal(records["7"].errorCode, "expired");
    assert.equal(report.problems.length, 1);
  });

  it("a refused message fails at once", async () => {
    const { records, report } = await run({ result: { outcome: "refused", code: "validation_error" } });
    assert.equal(records["7"].status, "failed");
    assert.equal(records["7"].errorCode, "validation_error");
    assert.deepEqual(counts(report), { sent: 0, cancelled: 0, failed: 1, waiting: 0 });
    assert.equal(report.problems.length, 1);
  });

  it("a refused key stops the run and leaves the rows waiting", async () => {
    const { messages, records, report } = await run({
      rows: [row(), row({ id: "8" })],
      result: { outcome: "misconfigured", code: "missing_api_key" },
    });
    assert.equal(messages.length, 1);
    assert.equal(records["7"].status, "pending");
    assert.equal(records["7"].firstUnclearAt, null, "nothing was sent, so the 20 hours do not start");
    assert.equal(records["7"].nextAttemptAt, null, "the claim's 10 minutes stand");
    assert.equal(records["8"], undefined);
    assert.deepEqual(counts(report), { sent: 0, cancelled: 0, failed: 0, waiting: 2 });
    assert.equal(report.problems.length, 1);
    assert.match(report.problems[0], /missing_api_key/);
    assert.deepEqual(events, []);
  });

  it("a mistyped key, as Resend answers it, leaves the row pending and stops the run", async () => {
    const fetch = async () =>
      new Response(JSON.stringify({ name: "validation_error", message: "API key is invalid" }), { status: 400 });
    const { messages, records, report } = await run({
      rows: [row(), row({ id: "8" })],
      result: (message) => sendWithResend(message, { apiKey: "test-key", fetch }),
    });
    assert.equal(messages.length, 1);
    assert.equal(records["7"].status, "pending");
    assert.equal(records["7"].errorCode, "invalid_api_key");
    assert.equal(records["8"], undefined);
    assert.equal(report.failed, 0);
    assert.equal(report.waiting, 2);
    assert.deepEqual(report.problems, ["Resend refused our key or sender (invalid_api_key)"]);
  });

  it("a refused key stops the run even when recording it fails", async () => {
    const { messages, report } = await run({
      rows: [row(), row({ id: "8" })],
      result: { outcome: "misconfigured", code: "missing_api_key" },
      failRecord: new Error("connection lost"),
    });
    assert.equal(messages.length, 1);
    assert.equal(report.waiting, 2);
    assert.match(report.problems[0], /missing_api_key/);
  });

  it("one row's error is a problem without its message, and the others still go out", async () => {
    const broken = Object.assign(new Error("bad value ann@example.test"), { code: "57014" });
    const { messages, report } = await run({ rows: [row(), row({ id: "8" })], failRecord: broken });
    assert.equal(messages.length, 2);
    assert.deepEqual(counts(report), { sent: 0, cancelled: 0, failed: 0, waiting: 2 });
    assert.equal(report.problems.length, 2);
    assert.match(report.problems[0], /57014/);
    assert.deepEqual(events, []);
  });
});

describe("email-sender timer", () => {
  const ENV = {
    EMAIL_ENABLED: "true",
    RESEND_API_KEY: "test-key",
    EMAIL_FROM: "SwatchWatch <hello@example.test>",
    PUBLIC_WEB_URL: "https://web.test/",
    WEBSITE_HOSTNAME: "api.test",
  };
  const context = { log() {}, warn() {}, error() {} };

  /** The config the timer passes on, or null when it did not run the sender. */
  async function configFor(env, problems = []) {
    let config = null;
    const run = async (deps) => {
      config = deps.config;
      return { sent: 0, cancelled: 0, failed: 0, waiting: 0, problems };
    };
    await emailSenderTimer({}, context, { run, env });
    return config;
  }

  it("does nothing unless EMAIL_ENABLED is exactly true", async () => {
    for (const value of [undefined, "", "false", "1"]) {
      assert.equal(await configFor({ EMAIL_ENABLED: value }), null);
    }
  });

  it("fails when a needed setting is missing", async () => {
    for (const name of ["RESEND_API_KEY", "EMAIL_FROM", "PUBLIC_WEB_URL", "WEBSITE_HOSTNAME"]) {
      for (const value of [undefined, " "]) {
        await assert.rejects(configFor({ ...ENV, [name]: value }), new RegExp(`email-sender failed: ${name} is not set`));
      }
    }
  });

  it("fails on an EMAIL_FROM that is not a sender address, without repeating it", async () => {
    const bad = [
      "SwatchWatch",
      "hello@",
      "@example.test",
      "hello@example.test, other@example.test",
      "<hello@example.test>",
      "SwatchWatch hello@example.test",
      "SwatchWatch <hello@example.test",
      "SwatchWatch <hello@example.test> extra",
      "SwatchWatch\n<hello@example.test>",
      "Swatch\nWatch <hello@example.test>",
      "Swatch\rWatch <hello@example.test>",
    ];
    for (const value of bad) {
      await assert.rejects(configFor({ ...ENV, EMAIL_FROM: value }), (error) => {
        assert.match(error.message, /email-sender failed: EMAIL_FROM is not a sender address/);
        assert.ok(!error.message.includes("example.test"));
        assert.ok(!error.message.includes("SwatchWatch"));
        return true;
      });
    }
  });

  it("accepts a bare address and a named one", async () => {
    for (const value of ["hello@example.test", "SwatchWatch <hello@example.test>", "Swatch Watch <hello@example.test>"]) {
      assert.equal((await configFor({ ...ENV, EMAIL_FROM: value })).from, value);
    }
  });

  it("builds the settings for each environment", async () => {
    assert.deepEqual(await configFor(ENV), {
      from: "SwatchWatch <hello@example.test>",
      webUrl: "https://web.test/",
      apiUrl: "https://api.test",
      environment: "local",
      subjectPrefix: "[local] ",
    });
    assert.equal((await configFor({ ...ENV, EMAIL_ENVIRONMENT: "dev" })).subjectPrefix, "[dev] ");
    const prod = await configFor({ ...ENV, EMAIL_ENVIRONMENT: "prod" });
    assert.deepEqual([prod.environment, prod.subjectPrefix], ["prod", ""]);
    const local = await configFor({ ...ENV, WEBSITE_HOSTNAME: "localhost:7071" });
    assert.equal(local.apiUrl, "http://localhost:7071");
    const lookalike = await configFor({ ...ENV, WEBSITE_HOSTNAME: "localhost.example.test" });
    assert.equal(lookalike.apiUrl, "https://localhost.example.test");
  });

  it("ends as failed when the run had a problem", async () => {
    await assert.rejects(configFor(ENV, ["welcome email 7 failed (expired)"]), /email-sender failed: welcome email 7/);
  });

  it("is registered every 5 minutes", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const read = (file) => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
    assert.match(read("index.ts"), /functions\/email-sender'/);
    assert.match(read("functions/email-sender.ts"), /registerTimer\("email-sender", \{\s*schedule: "0 \*\/5 \* \* \* \*"/);
  });
});
