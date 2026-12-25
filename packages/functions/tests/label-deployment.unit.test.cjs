/**
 * The label deployment an evaluation may choose for its own capture sessions (#625): the
 * allow-list, the admin gate, and what the session and its frames say about it.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  chooseLabelDeployment,
  labelDeploymentsFromFrames,
  listEvalLabelDeployments,
  sessionLabelDeployment,
} = require("../dist/lib/label-deployment");

const env = (value) => (value === undefined ? {} : { AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS: value });
const LISTED = env("gpt-4o-mini,gpt-4.1-mini");

describe("lib/label-deployment — listEvalLabelDeployments", () => {
  it("is empty when the setting is unset, empty or only separators", () => {
    for (const value of [undefined, "", "  ", " , ,"]) assert.deepEqual(listEvalLabelDeployments(env(value)), []);
  });
  it("trims names and drops blanks and repeats", () => {
    assert.deepEqual(listEvalLabelDeployments(env(" gpt-4o-mini, ,gpt-4.1-mini,gpt-4o-mini ")), ["gpt-4o-mini", "gpt-4.1-mini"]);
  });
});

describe("lib/label-deployment — chooseLabelDeployment", () => {
  it("chooses nothing when the request names none, whoever asks", () => {
    for (const role of ["user", "admin", undefined]) {
      for (const value of [undefined, null]) {
        assert.deepEqual(chooseLabelDeployment(value, role, LISTED), { ok: true, deployment: null });
      }
    }
  });
  it("gives an admin a listed deployment", () => {
    assert.deepEqual(chooseLabelDeployment("gpt-4.1-mini", "admin", LISTED), { ok: true, deployment: "gpt-4.1-mini" });
  });
  it("refuses a non-admin with the same 403 whether or not the name is listed", () => {
    for (const role of ["user", undefined, "", "Admin"]) {
      for (const value of ["gpt-4.1-mini", "nope", "", 7]) {
        assert.deepEqual(chooseLabelDeployment(value, role, LISTED), { ok: false, status: 403, error: "Admin role required" });
      }
    }
  });
  it("refuses an admin a name that is not exactly listed, without naming the allowed ones", () => {
    for (const value of ["nope", "", " gpt-4.1-mini", "GPT-4.1-MINI", "gpt-4o-mini,gpt-4.1-mini", "../x", 7, {}, ["gpt-4.1-mini"], true]) {
      const choice = chooseLabelDeployment(value, "admin", LISTED);
      assert.equal(choice.ok, false, JSON.stringify(value));
      assert.equal(choice.status, 400);
      assert.doesNotMatch(choice.error, /gpt/);
    }
  });
  it("is off while the allow-list is empty", () => {
    assert.equal(chooseLabelDeployment("gpt-4.1-mini", "admin", env("")).status, 400);
    assert.equal(chooseLabelDeployment("", "admin", env("")).status, 400);
  });
});

describe("lib/label-deployment — sessionLabelDeployment", () => {
  const metadata = { labelReader: { deployment: "gpt-4.1-mini" } };
  it("reads the stored choice for an admin only", () => {
    assert.equal(sessionLabelDeployment(metadata, "admin"), "gpt-4.1-mini");
    assert.equal(sessionLabelDeployment(metadata, "user"), null);
    assert.equal(sessionLabelDeployment(metadata, undefined), null);
  });
  it("is null when the session has none", () => {
    for (const value of [null, {}, { labelReader: null }, { labelReader: "x" }, { labelReader: { deployment: "" } }, { labelReader: { deployment: 5 } }]) {
      assert.equal(sessionLabelDeployment(value, "admin"), null);
    }
  });
});

describe("lib/label-deployment — labelDeploymentsFromFrames", () => {
  it("collects both label reads, sorted and without repeats, and ignores the glass read", () => {
    const frames = [
      { quality: { ai: { sticker: { deployment: "b" }, llmDeployment: "a" } } },
      { quality: { ai: { sticker: { deployment: "b" }, glass: { deployment: "glass" } } } },
      { quality: { ai: { sticker: { modelCalls: 0 } } } },
      { quality: null },
    ];
    assert.deepEqual(labelDeploymentsFromFrames(frames), ["a", "b"]);
    assert.deepEqual(labelDeploymentsFromFrames([]), []);
  });
});
