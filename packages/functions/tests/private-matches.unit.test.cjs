/**
 * Private shades the catalog has now (#1008, #536), without a database: the matching rule, the request
 * bodies, and the batch's dry run and skips. The SQL runs against Postgres in private-matches.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  CatalogMatchError,
  matchPrivateShade,
  parseCatalogMatchAnswer,
  parsePrivateMatchBatchBody,
  runPrivateMatchBatch,
} = require("../dist/lib/private-matches");
const { NailPhotosOnBothError } = require("../dist/lib/shade-review");

const candidate = (over = {}) => ({
  shadeId: "10", brand: "OPI", name: "Big Apple Red", finishes: [], finish: null, collection: null, aliases: [], storeSkus: [],
  colorName: null, vendorHex: null, detectedHex: null, nameHex: null, hexAgreement: null, ...over,
});
const privateShade = (over = {}) => ({
  shadeId: "500", brand: "OPI", name: "Big Apple Red", finishes: [], finish: null, collection: null, aliases: [],
  createdByUserId: "1", holderDeclined: false, candidates: [candidate()], ...over,
});
const differences = (mine, listed) => matchPrivateShade(privateShade({ ...mine, candidates: [candidate(listed)] })).differences;

describe("matchPrivateShade: exactly one catalog shade with the brand and the name", () => {
  it("none, one, several", () => {
    assert.deepEqual(matchPrivateShade(privateShade({ candidates: [] })), { outcome: "none" });
    const one = matchPrivateShade(privateShade());
    assert.deepEqual([one.outcome, one.target.shadeId, one.differences], ["exact", "10", []]);
    assert.deepEqual(matchPrivateShade(privateShade({ candidates: [candidate(), candidate({ shadeId: "11" })] })), {
      outcome: "several",
      candidateShadeIds: [10, 11],
    });
  });

  it("finishes contradict only when both sides name some and share none", () => {
    assert.deepEqual(differences({ finishes: ["matte"] }, { finishes: ["creme"] }), ["finish"]);
    assert.deepEqual(differences({ finishes: ["matte", "creme"] }, { finishes: ["creme"] }), []);
    assert.deepEqual(differences({ finishes: ["matte"] }, { finishes: [] }), []);
    assert.deepEqual(differences({}, { finishes: ["creme"] }), []);
    // The old single finish counts when there is no list.
    assert.deepEqual(differences({ finish: "matte" }, { finish: "Creme" }), ["finish"]);
    assert.deepEqual(differences({ finish: "creme" }, { finishes: ["creme"] }), []);
  });

  it("collections contradict only when both sides name one, whatever the punctuation", () => {
    assert.deepEqual(differences({ collection: "Spring 2026" }, { collection: "Fall 2026" }), ["collection"]);
    assert.deepEqual(differences({ collection: "holo-day" }, { collection: "Holo Day" }), []);
    assert.deepEqual(differences({ collection: "Spring 2026" }, { collection: null }), []);
    assert.deepEqual(differences({ collection: "  " }, { collection: "Fall" }), []);
  });

  it("vendor codes contradict unless one is shared, the store's SKU included", () => {
    assert.deepEqual(differences({ aliases: ["NLN25"] }, { aliases: ["ISLN25"] }), ["vendor_code"]);
    assert.deepEqual(differences({ aliases: ["nl-n25"] }, { aliases: ["NLN25", "ISLN25"] }), []);
    assert.deepEqual(differences({ aliases: ["NLN25"] }, { aliases: ["ISLN25"], storeSkus: ["NLN25"] }), []);
    assert.deepEqual(differences({ aliases: ["NLN25"] }, { aliases: [], storeSkus: ["40012"] }), [], "a SKU never contradicts");
    assert.deepEqual(differences({}, { aliases: ["ISLN25"] }), []);
  });

  it("names every difference, a holder's No among them", () => {
    assert.deepEqual(
      differences({ finishes: ["matte"], collection: "A", holderDeclined: true }, { finishes: ["creme"], collection: "B" }),
      ["finish", "collection", "holder_declined"]
    );
  });
});

describe("request bodies", () => {
  it("the batch is a dry run unless told otherwise, and refuses what it does not know", () => {
    assert.deepEqual(parsePrivateMatchBatchBody({}), { afterShadeId: 0, limit: 50, dryRun: true });
    assert.deepEqual(parsePrivateMatchBatchBody({ afterShadeId: 7, limit: 200, dryRun: false }), { afterShadeId: 7, limit: 200, dryRun: false });
    for (const [body, reason] of [
      [{ dryrun: false }, /Unknown field dryrun/],
      [{ dryRun: "false" }, /dryRun/],
      [{ dryRun: null }, /dryRun/],
      [{ limit: 201 }, /limit/],
      [{ limit: 1.5 }, /limit/],
      [{ afterShadeId: -1 }, /afterShadeId/],
      [{ afterShadeId: "3" }, /afterShadeId/],
      [[], /object/],
    ]) {
      assert.match(String(parsePrivateMatchBatchBody(body)), reason, JSON.stringify(body));
    }
  });

  it("an answer names the offer it is about", () => {
    assert.deepEqual(parseCatalogMatchAnswer({ answer: "accept", catalogShadeId: "12" }), { answer: "accept", catalogShadeId: 12 });
    for (const body of [{}, { answer: "yes", catalogShadeId: "12" }, { answer: "accept" }, { answer: "decline", catalogShadeId: "0" }, { answer: "accept", catalogShadeId: 12 }]) {
      assert.throws(() => parseCatalogMatchAnswer(body), (error) => error instanceof CatalogMatchError && error.status === 400);
    }
  });
});

describe("runPrivateMatchBatch", () => {
  /** A database that answers the page, the lock and the facts, and records the rest. */
  function fakeDb(rows, { reviewed = [] } = {}) {
    const statements = [];
    const query = async (sql, params) => {
      statements.push({ sql, params });
      if (/^SELECT src\.shade_id::text AS "shadeId"\s+FROM shade src/.test(sql)) {
        return { rows: rows.filter((r) => Number(r.shadeId) > params[0]).slice(0, params[1]).map((r) => ({ shadeId: r.shadeId })), rowCount: null };
      }
      if (/FOR UPDATE/.test(sql)) {
        return {
          rows: params[0].map((id) => ({
            shadeId: id, brandId: 1, productLineId: null, name: "", status: "user_submitted",
            reviewStatus: reviewed.includes(id) ? "rejected" : null, mergedIntoShadeId: null,
          })),
        };
      }
      if (/AS candidates/.test(sql)) return { rows: rows.filter((r) => params[0].includes(Number(r.shadeId))) };
      return { rows: [], rowCount: 0 };
    };
    const db = {
      statements,
      outcome: null,
      query,
      transaction: async (callback) => {
        try {
          const result = await callback({ query });
          db.outcome = "commit";
          return result;
        } catch (error) {
          db.outcome = "rollback";
          throw error;
        }
      },
    };
    return db;
  }
  const merges = [];
  const merge = async (_client, options) => {
    merges.push(options);
    if (options.sourceShadeId === 503) throw new NailPhotosOnBothError();
    return { movedInventoryRows: 1, combinedInventoryRows: 0, affectedUserIds: [7] };
  };
  const rows = [
    privateShade({ shadeId: "501" }),
    privateShade({ shadeId: "502", finishes: ["matte"], candidates: [candidate({ finishes: ["creme"] })] }),
    privateShade({ shadeId: "503" }),
    privateShade({ shadeId: "504", candidates: [candidate(), candidate({ shadeId: "11" })] }),
    privateShade({ shadeId: "505" }),
  ];

  it("merges the clear pairs, lists the rest, and writes one audit event per merge", async () => {
    merges.length = 0;
    const db = fakeDb(rows, { reviewed: [505] });
    const report = await runPrivateMatchBatch(db, { afterShadeId: 0, limit: 50, dryRun: false, adminUserId: 9 }, { merge });
    assert.equal(db.outcome, "commit");
    assert.deepEqual(report.merges.map((m) => [m.shadeId, m.targetShadeId]), [[501, 10]]);
    assert.deepEqual(report.skipped.map((s) => [s.shadeId, s.reasons, s.candidateShadeIds]), [
      [502, ["finish"], [10]],
      [503, ["nail_photos_on_both"], [10]],
      [504, ["several_matches"], [10, 11]],
    ]);
    // 505 was rejected by an admin between the page and the lock: not judged at all.
    assert.deepEqual(merges.map((m) => m.sourceShadeId), [501, 503]);
    assert.ok(merges.every((m) => m.adminUserId === 9 && m.inventoryQuantity === "same_status" && m.keepNameAsAlias === false));
    assert.equal(db.statements.filter((s) => /INSERT INTO admin_audit_event/.test(s.sql)).length, 1);
    assert.deepEqual([report.changedShadeIds, report.affectedUserIds], [[501, 10], [7, 1]]);
    assert.equal(report.nextAfterShadeId, null);
  });

  it("a dry run rolls back and reports the same, with nothing to invalidate", async () => {
    const db = fakeDb(rows, { reviewed: [505] });
    const report = await runPrivateMatchBatch(db, { afterShadeId: 0, limit: 50, dryRun: true, adminUserId: 9 }, { merge });
    assert.equal(db.outcome, "rollback");
    assert.deepEqual([report.dryRun, report.merged, report.skipped.length], [true, 1, 3]);
    assert.deepEqual([report.changedShadeIds, report.affectedUserIds], [[], []]);
  });

  it("pages by shade id until a page is not full", async () => {
    const step = (afterShadeId) => runPrivateMatchBatch(fakeDb(rows), { afterShadeId, limit: 2, dryRun: true, adminUserId: 9 }, { merge });
    assert.equal((await step(0)).nextAfterShadeId, 502);
    assert.equal((await step(502)).nextAfterShadeId, 504);
    assert.equal((await step(504)).nextAfterShadeId, null);
    const empty = await step(505);
    assert.deepEqual([empty.scanned, empty.nextAfterShadeId], [0, null]);
  });

  it("any other failure of a merge fails the batch", async () => {
    const db = fakeDb(rows);
    const broken = async () => {
      throw new Error("deadlock");
    };
    await assert.rejects(runPrivateMatchBatch(db, { afterShadeId: 0, limit: 1, dryRun: true, adminUserId: 9 }, { merge: broken }), /deadlock/);
    assert.equal(db.outcome, "rollback");
  });
});
