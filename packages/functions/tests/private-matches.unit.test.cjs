/**
 * Private shades the catalog has now (#1008, #536), without a database: the matching rule, the request
 * bodies, and the batch's dry run and skips. The SQL runs against Postgres in private-matches.e2e.test.cjs.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  CatalogMatchError,
  comparePairColors,
  matchPrivateShade,
  parseCatalogMatchAnswer,
  parsePrivateMatchBatchBody,
  runPrivateMatchBatch,
} = require("../dist/lib/private-matches");
const { retryDeadlocks } = require("../dist/functions/private-matches");
const { NailPhotosOnBothError } = require("../dist/lib/shade-review");

const candidate = (over = {}) => ({
  shadeId: "10", brand: "OPI", name: "Big Apple Red", finishes: [], finish: null, collection: null, aliases: [], storeSkus: [],
  colorName: null, vendorHex: null, detectedHex: null, nameHex: null, hexAgreement: null, holderDeclined: false, ...over,
});
const privateShade = (over = {}) => ({
  shadeId: "500", brand: "OPI", name: "Big Apple Red", finishes: [], finish: null, collection: null, aliases: [],
  vendorHex: null, detectedHex: null, nameHex: null, hexAgreement: null, createdByUserId: "1", candidates: [candidate()], ...over,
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

  it("colors contradict past 0.10 OKLAB, and only when both sides have one (Stella Chroma Classic Red)", () => {
    assert.deepEqual(differences({ vendorHex: "#C75B7F" }, { vendorHex: "#C8102E" }), ["color_differs"]);
    assert.deepEqual(differences({ vendorHex: "#C4113C" }, { vendorHex: "#C8102E" }), []);
    // 0.1002: over the line, though the report rounds it.
    const near = [privateShade({ vendorHex: "#000000" }), candidate({ vendorHex: "#000012" })];
    assert.equal(comparePairColors(...near).hexDistance, 0.1002);
    assert.deepEqual(differences({ vendorHex: "#000000" }, { vendorHex: "#000012" }), ["color_differs"]);
    assert.deepEqual(differences({ vendorHex: "#0000FF" }, {}), []);
    assert.deepEqual(differences({}, { detectedHex: "#0000FF" }), []);
    // The color shown is the one compared: vendor, then detected, then the name's.
    assert.deepEqual(differences({ nameHex: "#C8102E" }, { detectedHex: "#0000FF" }), ["color_differs"]);
    assert.deepEqual(comparePairColors(privateShade({ vendorHex: "#C75B7F" }), candidate()), { hex: "#C75B7F", targetHex: null, hexDistance: null });
  });

  it("names every difference, a holder's No among them", () => {
    assert.deepEqual(
      differences({ finishes: ["matte"], collection: "A" }, { finishes: ["creme"], collection: "B", holderDeclined: true }),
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

describe("retryDeadlocks", () => {
  const deadlock = () => Object.assign(new Error("deadlock detected"), { code: "40P01" });
  it("starts a move again that Postgres ended for a deadlock, three times at most", async () => {
    let runs = 0;
    assert.equal(await retryDeadlocks(async () => { if (++runs < 3) throw deadlock(); return "moved"; }), "moved");
    assert.equal(runs, 3);
    runs = 0;
    await assert.rejects(retryDeadlocks(async () => { runs += 1; throw deadlock(); }), { code: "40P01" });
    assert.equal(runs, 3);
  });
  it("passes any other failure on at once", async () => {
    let runs = 0;
    await assert.rejects(retryDeadlocks(async () => { runs += 1; throw new CatalogMatchError(409, "x", "match_changed"); }), { code: "match_changed" });
    assert.equal(runs, 1);
  });
});

describe("runPrivateMatchBatch", () => {
  /** A database that answers the page, the lock and the facts, and records the rest. */
  function fakeDb(rows, { reviewed = [] } = {}) {
    const statements = [];
    const query = async (sql, params) => {
      statements.push({ sql, params });
      if (/AS "candidateShadeIds"/.test(sql)) {
        return {
          rows: rows
            .filter((r) => Number(r.shadeId) > params[0])
            .slice(0, params[1])
            .map((r) => ({ shadeId: r.shadeId, candidateShadeIds: r.candidates.map((c) => c.shadeId) })),
        };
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
    // Both sides of every pair are locked by one statement, which orders them by id.
    const locks = db.statements.filter((s) => /FOR UPDATE/.test(s.sql));
    assert.equal(locks.length, 1);
    assert.deepEqual([...locks[0].params[0]].sort((a, b) => a - b), [10, 11, 501, 502, 503, 504, 505]);
    assert.match(locks[0].sql, /ORDER BY shade_id\s+FOR UPDATE/);
  });

  it("a catalog shade that turns up after the page was read is locked and judged again", async () => {
    const db = fakeDb([privateShade({ shadeId: "501" })]);
    const query = db.query;
    let loads = 0;
    const late = async (sql, params) => {
      const answer = await query(sql, params);
      // Between the page and the first look a second shade of the name appears; by the look after its lock its
      // color is what the first look could not know.
      if (!/AS candidates/.test(sql)) return answer;
      loads += 1;
      return { rows: answer.rows.map((r) => ({ ...r, vendorHex: "#C8102E", candidates: [candidate({ shadeId: "12", vendorHex: loads === 1 ? "#C8102E" : "#0000FF" })] })) };
    };
    const transaction = (callback) => callback({ query: late });
    const report = await runPrivateMatchBatch({ query, transaction }, { afterShadeId: 0, limit: 50, dryRun: false, adminUserId: 9 }, { merge });
    const locks = db.statements.filter((s) => /FOR UPDATE/.test(s.sql)).map((s) => s.params[0]);
    assert.deepEqual(locks, [[501, 10], [12]]);
    assert.equal(loads, 2);
    assert.deepEqual([report.merged, report.skipped[0].reasons], [0, ["color_differs"]]);
  });

  it("reports both colors and their distance for merged and skipped pairs", async () => {
    const pair = (shadeId, hex, targetHex) => privateShade({ shadeId, vendorHex: hex, candidates: [candidate({ vendorHex: targetHex })] });
    const db = fakeDb([pair("501", "#C4113C", "#C8102E"), pair("502", "#0000FF", "#C8102E"), pair("503", null, "#C8102E")]);
    const quiet = async () => ({ movedInventoryRows: 0, combinedInventoryRows: 0, affectedUserIds: [] });
    const report = await runPrivateMatchBatch(db, { afterShadeId: 0, limit: 50, dryRun: true, adminUserId: 9 }, { merge: quiet });
    const colors = ({ hex, targetHex, hexDistance }) => [hex, targetHex, hexDistance === null ? null : hexDistance > 0.1];
    assert.deepEqual(report.merges.map(colors), [["#C4113C", "#C8102E", false], [null, "#C8102E", null]]);
    assert.deepEqual(report.skipped.map((s) => [s.reasons, ...colors(s)]), [[["color_differs"], "#0000FF", "#C8102E", true]]);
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
