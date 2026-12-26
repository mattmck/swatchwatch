const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { parseArgs } = require("../dist/eval/bottle/cli");
const { indexFramesDir, readLocalFrameDataUrl, samplesInFramesDir } = require("../dist/eval/bottle/frames-dir");
const { diffResults } = require("../scripts/bottle-replay-diff.cjs");

const SCRIPTS = path.join(__dirname, "..", "scripts");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bottle-replay-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeTake(dir, frames) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".bottle-eval-import.json"), JSON.stringify({ version: 1, samples: [{ frames }] }));
}

describe("eval:bottle --frames-dir", () => {
  it("parses the folder", () => {
    assert.equal(parseArgs([]).framesDir, null);
    assert.equal(parseArgs(["--frames-dir", "/photos"]).framesDir, path.resolve("/photos"));
    assert.throws(() => parseArgs(["--frames-dir"]), /requires a value/);
  });

  it("finds the photos of bottles with and without take folders by frame id", (t) => {
    const dir = tempDir(t);
    writeTake(path.join(dir, "Essie - A", "run-1"), [{ surface: "front", source: "front-1.jpeg", frameId: "11" }]);
    writeTake(path.join(dir, "Essie - B"), [{ surface: "front", source: "front-1.png", frameId: "12" }]);
    fs.writeFileSync(path.join(dir, "Essie - B", "front-1.png"), "png bytes");
    const files = indexFramesDir(dir);
    assert.deepEqual([...files.keys()].sort(), [11, 12]);
    assert.equal(files.get(11), path.join(dir, "Essie - A", "run-1", "front-1.jpeg"));
    assert.equal(readLocalFrameDataUrl(files, 12), `data:image/png;base64,${Buffer.from("png bytes").toString("base64")}`);
    assert.throws(() => readLocalFrameDataUrl(files, 99), /Frame 99/);
  });

  it("keeps only the samples whose every frame is a photo in the folder", () => {
    const files = new Map([[1, "/a/front.jpeg"], [2, "/a/glass.jpeg"], [3, "/b/clip.mov"]]);
    const sample = (sampleId, ...ids) => ({ sampleId, frames: ids.map((frameId) => ({ frameId })) });
    const kept = samplesInFramesDir([sample(1, 1, 2), sample(2, 1, 9), sample(3, 3), sample(4)], files);
    assert.deepEqual(kept.map((s) => s.sampleId), [1]);
  });
});

describe("bottle-replay-diff", () => {
  const result = (sampleId, extra = {}) => ({
    sampleId, brand: "Essie", shadeName: `S${sampleId}`, outcome: "matched_correct", status: "matched",
    topEntityId: 5, candidateIds: [5], frames: 2, ms: 10, modelCalls: 2, createCard: false, failureStage: null, ...extra,
  });

  it("ignores timings", () => {
    assert.deepEqual(diffResults([result(1)], [result(1, { ms: 999 })]).differences, []);
  });

  it("names each changed bottle, and the ones only one report has", () => {
    const { counts, differences } = diffResults(
      [result(1), result(2), result(3)],
      [result(1), result(2, { outcome: "asked_has_correct", candidateIds: [5, 6] }), result(4)]
    );
    assert.deepEqual(counts.matched_correct, { before: 3, after: 2 });
    assert.deepEqual(counts.asked_has_correct, { before: 0, after: 1 });
    assert.deepEqual(differences.map((d) => d.sampleId), [3, 2, 4]);
    assert.equal(differences[1].changes[0], 'outcome "matched_correct" → "asked_has_correct"');
  });
});

describe("bottle-replay scripts", () => {
  /** Runs the host script with a fake `az` and a fake `func` that reports what it was given. */
  function runHost(t, mode, env = {}) {
    const dir = tempDir(t);
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    const calls = path.join(dir, "az-calls");
    fs.writeFileSync(
      path.join(bin, "az"),
      `#!/usr/bin/env bash
echo "$*" >> "${calls}"
case "$*" in
  *"functionapp list"*) echo swatchwatch-dev-func-test ;;
  *AZURE_OPENAI_KEY*) echo "@Microsoft.KeyVault(SecretUri=https://kvdevtest.vault.azure.net/secrets/openai-key)" ;;
  *"secret show"*) echo SECRET-VALUE ;;
  *ENDPOINT*) echo https://azure.test/ ;;
  *INTELLIGENCE_KEY*) echo "@Microsoft.KeyVault(SecretUri=https://kvdevtest.vault.azure.net/secrets/di-key)" ;;
  *DEPLOYMENT*) echo hex-detector ;;
esac
`,
      { mode: 0o755 }
    );
    fs.writeFileSync(
      path.join(bin, "func"),
      `#!/usr/bin/env bash
[ "$AZURE_OPENAI_KEY" = SECRET-VALUE ] && echo "key passed"
echo "mode=$AI_REPLAY_MODE deployment=$AZURE_OPENAI_DEPLOYMENT endpoint=$AZURE_OPENAI_ENDPOINT db=$PGHOST/$PGDATABASE"
`,
      { mode: 0o755 }
    );
    const recording = path.join(dir, "recording");
    const run = (runMode) =>
      spawnSync("bash", [path.join(SCRIPTS, "bottle-replay-host.sh"), runMode, recording], {
        encoding: "utf8",
        env: { HOME: dir, PATH: `${bin}:${process.env.PATH}`, ...env },
      });
    return { result: run(mode), run, recording, calls };
  }

  it("record passes the keys to the host only, and replay needs no Azure", (t) => {
    const { result, run, recording, calls } = runHost(t, "record");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /key passed/);
    assert.match(result.stdout, /mode=record deployment=hex-detector endpoint=https:\/\/azure\.test\/ db=localhost\/swatchwatch_replay/);
    assert.doesNotMatch(result.stdout + result.stderr, /SECRET-VALUE/);
    const saved = fs.readFileSync(path.join(recording, "host.env"), "utf8");
    assert.match(saved, /^AZURE_OPENAI_DEPLOYMENT=hex-detector$/m);
    assert.doesNotMatch(saved, /SECRET-VALUE|KEY|ENDPOINT/);
    for (const call of fs.readFileSync(calls, "utf8").trim().split("\n")) assert.match(call, / (list|show) /);

    fs.rmSync(calls);
    const replay = run("replay");
    assert.equal(replay.status, 0, replay.stderr);
    assert.match(replay.stdout, /mode=replay deployment=hex-detector endpoint=https:\/\/ai-replay\.invalid/);
    assert.equal(fs.existsSync(calls), false);
  });

  it("refuses a resource group or app that is not dev", (t) => {
    const group = runHost(t, "record", { DEV_RESOURCE_GROUP: "swatchwatch-prod-rg" });
    assert.equal(group.result.status, 1);
    assert.match(group.result.stderr, /not a dev resource group/);
    assert.equal(fs.existsSync(group.calls), false);
    const app = runHost(t, "record", { DEV_FUNCTION_APP: "swatchwatch-prod-func" });
    assert.equal(app.result.status, 1);
    assert.match(app.result.stderr, /not a dev Function App/);
  });

  it("only ever recreates a replay database", (t) => {
    const result = spawnSync("bash", [path.join(SCRIPTS, "bottle-replay-db.sh"), "load", tempDir(t)], {
      encoding: "utf8",
      env: { ...process.env, REPLAY_PGDATABASE: "swatchwatch" },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /must start with swatchwatch_replay/);
  });
});
