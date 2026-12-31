const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { runHexRemeasureBatch } = require("../dist/lib/hex-remeasure");
const { parseHexRemeasureBody, remeasureHexes } = require("../dist/functions/hex-remeasure-admin");

const chips = (...pairs) => pairs.map(([hex, fraction]) => ({ hex, fraction }));
const PHOTOS = {
  vixen: chips(["#FFFFFF", 0.5005], ["#5A0227", 0.1548], ["#690835", 0.078], ["#161316", 0.0348]),
  trueBlue: chips(["#FFFFFF", 0.7], ["#7D9BBB", 0.12], ["#A8A7A7", 0.01]),
  hand: chips(["#D99778", 0.3], ["#2B2A2C", 0.2], ["#7A1D25", 0.07]),
};
const shade = (shadeId, name, hex, method, storageUrl) => ({ shadeId: String(shadeId), brand: "Brand", name, hex, method, storageUrl });
const ROWS = [
  shade(1, "Vixen", "#A500B5", "vision-direct", "vixen"),
  shade(2, "True Blue", "#A8A7A7", "vision-snap", "trueBlue"),
  shade(3, "Confirmed", "#5A0227", "vision-snap", "vixen"),
  shade(4, "On a hand", "#D5006D", "vision-direct", "hand"),
  shade(5, "Gone", "#D5006D", "vision-direct", "missing"),
];

/** Every write is made in a transaction, on the client it hands out. */
const inTransaction = (query) => async (work) => work({ query });

function run(options = {}, { rows = ROWS, updateRows = [{ shade_id: 1 }] } = {}) {
  const updates = [];
  const read = [];
  const statements = [];
  const deps = {
    query: async () => ({ rows }),
    transaction: inTransaction(async (sql, params) => {
      statements.push(sql);
      if (/^\s*UPDATE/.test(sql)) {
        updates.push({ sql, params });
        return { rows: updateRows };
      }
      return { rows: [] };
    }),
    measure: async (url) => {
      read.push(url);
      if (!PHOTOS[url]) throw new Error("blob gone");
      return PHOTOS[url];
    },
  };
  return runHexRemeasureBatch(deps, { afterShadeId: 0, limit: 100, dryRun: true, ...options }).then((result) => ({ result, updates, statements, read }));
}

describe("runHexRemeasureBatch", () => {
  it("reports what it would change and writes nothing in a dry run", async () => {
    const { result, updates } = await run();
    assert.equal(updates.length, 0);
    assert.deepEqual(result.changes, [
      { shadeId: 1, brand: "Brand", name: "Vixen", from: "#A500B5", to: "#5A0227", rule: "hue" },
      { shadeId: 2, brand: "Brand", name: "True Blue", from: "#A8A7A7", to: "#7D9BBB", rule: "color_over_grey" },
    ]);
    assert.deepEqual(
      { scanned: result.scanned, measured: result.measured, updated: result.updated, unchanged: result.unchanged },
      { scanned: 5, measured: 3, updated: 2, unchanged: 1 }
    );
  });

  it("does not read the photo of a confirmed color", async () => {
    const { read } = await run({}, { rows: [ROWS[2]] });
    assert.deepEqual(read, []);
  });

  it("leaves a color measured from the polish behind the bottle alone", async () => {
    const rows = ["photo-smear/v1", "photo-smear/2026-12-30"].map((promptVersion) => ({ ...ROWS[0], promptVersion }));
    const { result, read, updates } = await run({ dryRun: false }, { rows });
    assert.deepEqual({ read, updates, changes: result.changes }, { read: [], updates: [], changes: [] });
    assert.equal((await run({}, { rows: [{ ...ROWS[0], promptVersion: "v9" }] })).result.updated, 1);
  });

  it("lists a photo it cannot read and goes on", async () => {
    const { result } = await run();
    assert.equal(result.unreadableImages, 1);
    assert.deepEqual(result.failures, [{ shadeId: 5, error: "blob gone" }]);
  });

  it("writes the hex and method only over the values it read", async () => {
    const { result, updates, statements } = await run({ dryRun: false }, { rows: [ROWS[0]] });
    assert.equal(result.updated, 1);
    assert.equal(statements.length, 2);
    assert.match(statements[0], /FROM shade WHERE shade_id = \$1 FOR UPDATE/, "the lock comes before the write");
    assert.deepEqual(updates[0].params, [1, "#5A0227", "vision-snap", "#A500B5", "vision-direct"]);
    assert.match(updates[0].sql, /detected_hex = \$4 AND detected_hex_method = \$5/);
  });

  it("does not count a shade someone changed meanwhile", async () => {
    const { result } = await run({ dryRun: false }, { rows: [ROWS[0]], updateRows: [] });
    assert.equal(result.updated, 0);
    assert.deepEqual(result.changes, []);
    assert.equal(result.unchanged, 1);
  });

  it("keeps the changes it wrote when another write fails", async () => {
    const rows = [ROWS[0], ROWS[1]];
    const deps = {
      query: async () => ({ rows }),
      transaction: inTransaction(async (_sql, params) => {
        if (params[0] === 2) throw new Error("deadlock detected");
        return { rows: [{ shade_id: params[0] }] };
      }),
      measure: async (url) => PHOTOS[url],
    };
    const result = await runHexRemeasureBatch(deps, { afterShadeId: 0, limit: 100, dryRun: false });
    assert.deepEqual(result.changes, [
      { shadeId: 1, brand: "Brand", name: "Vixen", from: "#A500B5", to: "#5A0227", rule: "hue" },
    ]);
    assert.deepEqual(result.failures, [{ shadeId: 2, error: "write failed: deadlock detected" }]);
    assert.deepEqual(
      { measured: result.measured, updated: result.updated, unchanged: result.unchanged },
      { measured: 2, updated: 1, unchanged: 1 }
    );
  });

  it("returns a cursor only for a full batch", async () => {
    assert.equal((await run({ limit: 5 })).result.nextAfterShadeId, 5);
    assert.equal((await run({ limit: 6 })).result.nextAfterShadeId, null);
  });
});

describe("parseHexRemeasureBody", () => {
  it("is a dry run from the start unless told otherwise", () => {
    assert.deepEqual(parseHexRemeasureBody({}), { afterShadeId: 0, limit: 100, dryRun: true });
    assert.deepEqual(parseHexRemeasureBody({ afterShadeId: 7, limit: 300, dryRun: false }), { afterShadeId: 7, limit: 300, dryRun: false });
  });

  it("rejects bad values", () => {
    assert.match(parseHexRemeasureBody({ afterShadeId: -1 }), /afterShadeId/);
    assert.match(parseHexRemeasureBody({ limit: 301 }), /limit/);
    assert.match(parseHexRemeasureBody({ dryRun: "false" }), /dryRun/);
  });
});

describe("remeasureHexes", () => {
  it("refuses while the snap step is off, so it cannot replace a stronger model's own answers", async () => {
    const before = { storage: process.env.AZURE_STORAGE_CONNECTION, snap: process.env.HEX_DETECTION_SNAP_ENABLED };
    process.env.AZURE_STORAGE_CONNECTION = "UseDevelopmentStorage=true";
    process.env.HEX_DETECTION_SNAP_ENABLED = "false";
    try {
      const response = await remeasureHexes({ text: async () => "{}" }, {});
      assert.equal(response.status, 409);
      assert.match(response.jsonBody.error, /HEX_DETECTION_SNAP_ENABLED/);
    } finally {
      for (const [key, value] of [["AZURE_STORAGE_CONNECTION", before.storage], ["HEX_DETECTION_SNAP_ENABLED", before.snap]]) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
