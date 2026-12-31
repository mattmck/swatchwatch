const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { runHexRereadBatch } = require("../dist/lib/hex-reread");
const { parseHexRereadBody } = require("../dist/functions/hex-reread-admin");

const DEPLOYMENT = "gpt-5.4-mini-color";
const shade = (shadeId, name, hex, method = "vision-direct") => ({ shadeId: String(shadeId), brand: "Brand", name, hex, method, storageUrl: `photo-${shadeId}` });
const ROWS = [shade(1, "Dear Diary", "#D5006D"), shade(2, "Same", "#111111"), shade(3, "Graphic", "#000000"), shade(4, "Gone", "#A500B5")];
const answer = (hex, extra = {}) => ({ hex, confidence: 0.9, finishes: ["creme"], provider: "azure-openai", method: "vision-direct", model: DEPLOYMENT, promptVersion: "p1", ...extra });
const ANSWERS = { "photo-1": answer("#D97AE0"), "photo-2": answer("#111111"), "photo-3": answer(null) };

async function run(options = {}, { rows = ROWS, updated = [{ shade_id: 1 }], read } = {}) {
  const selects = [];
  const updates = [];
  const statements = [];
  const asked = [];
  const deps = {
    deployment: DEPLOYMENT,
    sameModel: ["color-batch"],
    query: async (sql, params) => {
      selects.push({ sql, params });
      return { rows };
    },
    // Every write is made in a transaction, on the client it hands out.
    transaction: (work) =>
      work({
        query: async (sql, params) => {
          statements.push(sql);
          if (!/^\s*(WITH cleared AS \(\s*)?UPDATE/.test(sql)) return { rows: [] };
          updates.push({ sql, params });
          return { rows: updated };
        },
      }),
    read: read ?? (async (row) => {
      asked.push(row);
      if (!ANSWERS[row.storageUrl]) throw new Error("blob gone");
      return ANSWERS[row.storageUrl];
    }),
  };
  const result = await runHexRereadBatch(deps, { afterShadeId: 0, limit: 40, includeConfirmed: false, dryRun: true, ...options });
  return { result, selects, updates, statements, asked };
}

describe("runHexRereadBatch", () => {
  it("only counts in a dry run: no AI call, no write", async () => {
    const { result, updates, asked } = await run();
    assert.equal(asked.length, 0);
    assert.equal(updates.length, 0);
    assert.deepEqual([result.scanned, result.read, result.updated, result.changes.length], [4, 0, 0, 0]);
    assert.equal(result.deployment, DEPLOYMENT);
  });

  it("stores the model's own color with where it came from, and lists the old one", async () => {
    const { result, updates } = await run({ dryRun: false });
    assert.deepEqual(result.changes, [{ shadeId: 1, brand: "Brand", name: "Dear Diary", from: "#D5006D", to: "#D97AE0" }]);
    const write = updates.find((u) => u.params[0] === 1);
    assert.deepEqual(write.params, [1, "#D97AE0", 0.9, "vision-direct", DEPLOYMENT, "p1", "#D5006D", "vision-direct"]);
    assert.doesNotMatch(write.sql, /finishes/, "finishes are left alone");
  });

  it("locks the polish before the write", async () => {
    const { statements } = await run({ dryRun: false }, { rows: [ROWS[0]] });
    assert.equal(statements.length, 2);
    assert.match(statements[0], /FROM shade WHERE shade_id = \$1 FOR UPDATE/);
    assert.match(statements[1], /^\s*UPDATE shade/);
  });

  it("marks an equal color as read by this model without listing a change", async () => {
    const { result, updates } = await run({ dryRun: false }, { rows: [ROWS[1]] });
    assert.equal(updates.length, 1);
    assert.deepEqual([result.updated, result.unchanged, result.changes.length], [0, 1, 0]);
  });

  it("keeps the color when the model sees none or the photo cannot be read, and goes on", async () => {
    const { result, updates } = await run({ dryRun: false });
    assert.deepEqual(result.failures.map((f) => f.shadeId), [3, 4]);
    assert.equal(updates.some((u) => [3, 4].includes(u.params[0])), false);
    assert.equal(result.updated, 1);
  });

  it("does not list a change somebody else overtook", async () => {
    const { result } = await run({ dryRun: false }, { rows: [ROWS[0]], updated: [] });
    assert.deepEqual([result.updated, result.unchanged, result.changes.length], [0, 1, 0]);
  });

  it("keeps the changes it wrote when another write fails", async () => {
    let n = 0;
    const result = await runHexRereadBatch(
      {
        deployment: DEPLOYMENT,
        concurrency: 1,
        query: async () => ({ rows: [ROWS[0], shade(5, "B", "#222222")] }),
        transaction: async (work) => {
          if (++n === 2) throw new Error("deadlock");
          return work({ query: async () => ({ rows: [{ shade_id: 1 }] }) });
        },
        read: async () => answer("#ABCDEF"),
      },
      { afterShadeId: 0, limit: 40, includeConfirmed: false, dryRun: false }
    );
    assert.equal(result.changes.length, 1);
    assert.match(result.failures[0].error, /write failed: deadlock/);
  });

  it("stops the run when the model answers nobody", async () => {
    const rows = [1, 2, 3, 4, 5].map((id) => shade(id, "x", "#D5006D"));
    await assert.rejects(run({ dryRun: false }, { rows, read: async () => { throw new Error("401 bad key"); } }), /every read failed.*401 bad key/i);
  });

  it("skips shades this model already read, and confirmed colors unless asked", async () => {
    const plain = (await run()).selects[0];
    assert.match(plain.sql, /detected_hex_model <> ALL\(\$3::text\[\]\)/);
    assert.deepEqual(plain.params[2], [DEPLOYMENT, "color-batch"], "nor one the same model read in an import");
    assert.deepEqual(plain.params[3], ["vision-direct"]);
    assert.deepEqual((await run({ includeConfirmed: true })).selects[0].params[3], ["vision-direct", "vision-snap"]);
  });

  it("removes a color taken from a stand-in picture, without asking the model", async () => {
    const standIn = { ...shade(5, "Year of the Dragon", "#111111"), checksum: "c0ffee", standIn: true };
    const { result, updates, asked, selects } = await run({ dryRun: false }, { rows: [standIn, ROWS[0]] });
    assert.deepEqual(asked.map((row) => row.shadeId), [1]);
    assert.deepEqual([result.scanned, result.cleared], [1, 1]);
    assert.deepEqual(result.changes.find((change) => change.shadeId === 5).to, null);
    const clear = updates.find((update) => update.params[0] === 5);
    assert.match(clear.sql, /detected_hex = NULL/);
    assert.match(clear.params[2], /^c0ffee\|/, "the next import does not ask about this picture again");
    assert.equal(selects[0].params[4], 5);
    const { statements } = await run({ dryRun: false }, { rows: [standIn] });
    assert.match(statements[0], /^SELECT 1 FROM shade WHERE shade_id = \$1 FOR UPDATE$/, "the lock first, as for a new color");
    assert.match(statements[1], /^WITH cleared AS \([\s\S]*AND NOT EXISTS \([\s\S]*shade_extra_color/);
    const dry = await run({}, { rows: [standIn] });
    assert.deepEqual([dry.result.cleared, dry.updates.length], [1, 0]);
  });

  it("pages by shade id", async () => {
    assert.equal((await run({ limit: 4 })).result.nextAfterShadeId, 4);
    assert.equal((await run({ limit: 5 })).result.nextAfterShadeId, null);
  });
});

describe("parseHexRereadBody", () => {
  it("defaults to a dry run over unconfirmed colors", () => {
    assert.deepEqual(parseHexRereadBody({}), { afterShadeId: 0, limit: 40, includeConfirmed: false, dryRun: true });
  });
  it("rejects bad values", () => {
    for (const body of [{ limit: 0 }, { limit: 101 }, { afterShadeId: -1 }, { dryRun: "no" }, { includeConfirmed: 1 }]) {
      assert.equal(typeof parseHexRereadBody(body), "string");
    }
  });
});
