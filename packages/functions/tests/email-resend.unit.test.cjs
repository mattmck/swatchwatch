/** Unit tests for lib/email/resend (#1081): one call to Resend and what its answer means. Never contacts Resend. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { sendWithResend } = require("../dist/lib/email/resend");

const MESSAGE = {
  from: "SwatchWatch <hello@example.test>",
  to: "ann@example.test",
  subject: "Hello",
  html: "<p>Hello</p>",
  text: "Hello",
  headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  idempotencyKey: "local/welcome/7/1798000000000",
};

const send = (fetch) => sendWithResend(MESSAGE, { apiKey: "test-key", fetch });
const answer = (status, body) => async () =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("sendWithResend", () => {
  it("posts the message once, with the key and the send-once key in the headers", async () => {
    const calls = [];
    await send(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "re_1" }), { status: 200 });
    });
    assert.equal(calls.length, 1);
    const [{ url, init }] = calls;
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(init.method, "POST");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer test-key");
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("idempotency-key"), "local/welcome/7/1798000000000");
    assert.ok(headers.get("user-agent"), "Resend refuses a request without one");
    const { idempotencyKey: _key, ...body } = MESSAGE;
    assert.deepEqual(JSON.parse(init.body), body);
  });

  const cases = [
    [200, { id: "re_1" }, { outcome: "sent", providerId: "re_1" }],
    [200, "not json", { outcome: "sent", providerId: null }],
    [409, { name: "invalid_idempotent_request" }, { outcome: "sent", providerId: null }],
    [409, { name: "concurrent_idempotent_requests" }, { outcome: "unclear", code: "concurrent_idempotent_requests" }],
    [409, "", { outcome: "unclear", code: "http_409" }],
    [500, { name: "application_error" }, { outcome: "unclear", code: "application_error" }],
    [503, "<html>", { outcome: "unclear", code: "http_503" }],
    [429, { name: "daily_quota_exceeded" }, { outcome: "over_limit", code: "daily_quota_exceeded" }],
    [429, "null", { outcome: "over_limit", code: "http_429" }],
    [401, { name: "missing_api_key" }, { outcome: "misconfigured", code: "missing_api_key" }],
    [403, { name: "validation_error" }, { outcome: "misconfigured", code: "validation_error" }],
    [400, { name: "validation_error" }, { outcome: "refused", code: "validation_error" }],
    [422, {}, { outcome: "refused", code: "http_422" }],
  ];
  for (const [status, body, expected] of cases) {
    it(`${status} ${JSON.stringify(body)} is ${expected.outcome}`, async () => {
      assert.deepEqual(await send(answer(status, body)), expected);
    });
  }

  it("never returns Resend's message, or a name that is not a plain code", async () => {
    const message = "ann@example.test is not allowed";
    assert.deepEqual(await send(answer(422, { name: "invalid_parameter", message })), {
      outcome: "refused",
      code: "invalid_parameter",
    });
    assert.deepEqual(await send(answer(422, { name: message })), { outcome: "refused", code: "http_422" });
  });

  describe("a 400 or 422 that is our own fault is misconfigured, under a fixed code", () => {
    const FORMAT = "The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.";
    const messages = [
      ["API key is invalid", { outcome: "misconfigured", code: "invalid_api_key" }],
      [`Invalid \`from\` field. ${FORMAT}`, { outcome: "misconfigured", code: "invalid_from" }],
      ["The from address is not valid.", { outcome: "misconfigured", code: "invalid_from" }],
      [`Invalid \`to\` field. ${FORMAT}`, { outcome: "refused", code: "validation_error" }],
      ["Invalid `to` field. Remove the spaces from the address.", { outcome: "refused", code: "validation_error" }],
      ["Invalid `to` field. It must differ from the `from` field.", { outcome: "refused", code: "validation_error" }],
      [{ odd: "from" }, { outcome: "refused", code: "validation_error" }],
    ];
    for (const status of [400, 422]) {
      for (const [message, expected] of messages) {
        it(`${status} ${JSON.stringify(message)}`, async () => {
          assert.deepEqual(await send(answer(status, { name: "validation_error", message })), expected);
        });
      }
    }

    it("a key that cannot be put in a header is a wrong key, not a network error", async () => {
      const fetch = () => assert.fail("nothing to send with");
      for (const apiKey of ["test\u2013key", "test\nkey", "test key"]) {
        assert.deepEqual(await sendWithResend(MESSAGE, { apiKey, fetch }), {
          outcome: "misconfigured",
          code: "invalid_api_key",
        });
      }
    });
  });

  it("a network error is unclear", async () => {
    const result = await send(async () => {
      throw new TypeError("fetch failed for ann@example.test");
    });
    assert.deepEqual(result, { outcome: "unclear", code: "network_error" });
  });

  it("falls back to the status when the connection drops during the body", async () => {
    const result = await send(async () => ({
      status: 422,
      json: async () => {
        throw new TypeError("terminated");
      },
    }));
    assert.deepEqual(result, { outcome: "refused", code: "http_422" });
  });

  /** Replaces the real 10 s timer with one the test fires itself. */
  function controlledLimit(t) {
    const controller = new AbortController();
    t.mock.method(AbortSignal, "timeout", (ms) => {
      assert.equal(ms, 10_000);
      return controller.signal;
    });
    return () => controller.abort(new DOMException("timed out", "TimeoutError"));
  }
  const untilAborted = (signal) =>
    new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

  it("no answer within 10 s is unclear", async (t) => {
    const expire = controlledLimit(t);
    const pending = send((_url, { signal }) => untilAborted(signal));
    expire();
    assert.deepEqual(await pending, { outcome: "unclear", code: "timeout" });
  });

  it("the 10 s cover the body too", async (t) => {
    const expire = controlledLimit(t);
    const pending = send(async (_url, { signal }) => ({
      status: 200,
      json: () => {
        const body = untilAborted(signal);
        expire();
        return body;
      },
    }));
    assert.deepEqual(await pending, { outcome: "unclear", code: "timeout" });
  });
});
