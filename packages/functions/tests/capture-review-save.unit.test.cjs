/**
 * The named saves of the inventory review (#533, `lib/capture-review-save.ts`): what is remembered of
 * one, and what taking it back may touch. The database is a small stand-in for the one session and the
 * caller's rows; `capture-auto-add.e2e.test.cjs` runs the same routes on Postgres.
 */
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  prepareReviewSave,
  recordReviewSave,
  takeBackReviewSave,
  ReviewSaveRefusedError,
} = require("../dist/lib/capture-review-save");

const USER = 1;
const CAPTURE = "11111111-1111-4111-8111-111111111111";
const SHADE = 7;
let rows;
let session;
let clock;

const client = {
  async query(sql, params) {
    const text = sql.replace(/\s+/g, " ").trim();
    const answer = (...found) => ({ rows: found.filter(Boolean).map((row) => ({ ...row })) });
    if (/FROM app_user/.test(text)) return answer();
    if (/^SELECT capture_session_id/.test(text)) return answer({ id: 1, ...session });
    if (/^SELECT review_save/.test(text)) return answer({ reviewSave: session.reviewSave });
    if (/SET review_save = \$3/.test(text)) return (session.reviewSave = JSON.parse(params[2])), answer();
    if (/SET outcome = 'dismissed'/.test(text)) return (session.outcome = "dismissed"), answer();
    if (/SET metadata = metadata - 'saveUndo'/.test(text)) return delete session.metadata.saveUndo, answer();
    const byId = (id) => rows.find((row) => row.id === id);
    if (/^SELECT status, quantity.* shade_id = \$2 FOR UPDATE/.test(text)) return answer(rows.find((r) => r.shadeId === params[1]));
    if (/^SELECT updated_at::text/.test(text)) return answer({ savedAt: byId(params[0]).updatedAt });
    if (/^SELECT shade_id::text/.test(text)) return answer(byId(params[0]));
    if (/ AS bare/.test(text)) {
      const unchanged = byId(params[0]).updatedAt === params[2];
      return answer({ unchanged, bare: unchanged && !byId(params[0]).rating });
    }
    if (/^SELECT 1 FROM shade/.test(text)) return answer(rows.find((r) => r.shadeId === params[1]) && {});
    if (/^DELETE FROM user_inventory_item/.test(text)) return (rows = rows.filter((r) => r.id !== params[0])), answer();
    if (/^UPDATE user_inventory_item/.test(text)) return write(params[1], { status: params[2], quantity: params[3], ...(params.length > 4 ? { storagePlaceId: params[4] } : {}) }), answer();
    throw new Error(`unexpected SQL: ${text}`);
  },
};

/** Any write of a row, by anybody. */
function write(id, change) {
  clock += 1;
  const row = rows.find((r) => r.id === id) ?? { id, shadeId: SHADE };
  if (!rows.includes(row)) rows.push(row);
  Object.assign(row, change, { updatedAt: `t${clock}` });
}

/** A named save as `PUT /api/polishes/{id}` makes it. `meanwhile` runs between its look and its write. */
async function save(saveId, change, meanwhile = () => {}) {
  const prepared = await prepareReviewSave(client, { userId: USER, captureId: CAPTURE, saveId, shadeId: SHADE });
  if (prepared.repeat) return "repeat";
  meanwhile();
  const inserted = rows.length === 0;
  const inventoryItemId = rows[0]?.id ?? "50";
  write(inventoryItemId, change);
  const { before } = prepared;
  await recordReviewSave(client, { userId: USER, captureId: CAPTURE, saveId, shadeId: SHADE, before, inventoryItemId, inserted });
  return "written";
}
const takeBack = async (saveId) =>
  (await takeBackReviewSave(client, { userId: USER, captureId: CAPTURE, saveId })).response.result;
const list = () => rows.map(({ status, quantity }) => ({ status, quantity }));
const OWNED = { status: "owned", quantity: 1 };
const ARCHIVED = { status: "archived", quantity: 2, storagePlaceId: "31" };

beforeEach(() => {
  rows = [];
  session = { status: "processing", outcome: "added", reviewSave: null, metadata: { saveUndo: { shadeId: String(SHADE) } } };
  clock = 0;
});

describe("taking a save of the review back", () => {
  it("puts back where the polish lived before, but a record from before places leaves it (#1117)", async () => {
    write("50", ARCHIVED);
    await save("a", { ...OWNED, storagePlaceId: "32" });
    assert.equal(await takeBack("a"), "restored");
    assert.equal(rows[0].storagePlaceId, "31");

    await save("b", { ...OWNED, storagePlaceId: "32" });
    delete session.reviewSave.last.before.storagePlaceId;
    assert.equal(await takeBack("b"), "restored");
    assert.equal(rows[0].storagePlaceId, "32");
  });

  it("removes the row it made, or puts back what was there", async () => {
    assert.equal(await save("a", OWNED), "written");
    assert.equal(await save("a", OWNED), "repeat");
    assert.equal(await takeBack("a"), "restored");
    assert.deepEqual(list(), []);
    assert.equal(session.outcome, "dismissed");
    assert.deepEqual(session.metadata, {}, "the scan's other undo has nothing left to take back");

    write("60", { status: "wishlist", quantity: 0 });
    await save("b", OWNED);
    assert.equal(await takeBack("b"), "restored");
    assert.deepEqual(list(), [{ status: "wishlist", quantity: 0 }]);
  });

  it("leaves a row that another request made between its look and its write", async () => {
    // An automatic add in another tab: this save finds no row, and then updates that one.
    assert.equal(await save("a", OWNED, () => write("51", OWNED)), "written");
    assert.equal(await takeBack("a"), "kept");
    assert.deepEqual(list(), [OWNED]);
    assert.equal(await save("a", OWNED), "repeat", "and it is still known as that save");
  });

  it("refuses a save that was given up however late it arrives, also after the next one", async () => {
    assert.equal(await takeBack("a"), "nothing");
    assert.equal(await save("b", { status: "owned", quantity: 2 }), "written");
    await assert.rejects(save("a", OWNED), ReviewSaveRefusedError);
    assert.deepEqual(list(), [{ status: "owned", quantity: 2 }]);
    assert.equal(await takeBack("b"), "restored", "b is still the one that can be taken back");
    for (const late of ["a", "b"]) await assert.rejects(save(late, OWNED), ReviewSaveRefusedError);
  });

  it("refuses a second copy of a save that a later one followed", async () => {
    await save("a", OWNED);
    await save("b", { status: "owned", quantity: 2 });
    await assert.rejects(save("a", OWNED), ReviewSaveRefusedError);
    // Giving up the first answer now does not touch the second.
    assert.equal(await takeBack("a"), "nothing");
    assert.deepEqual(list(), [{ status: "owned", quantity: 2 }]);
  });

  it("says kept when its row was folded into another, and restored when the polish is off the list", async () => {
    await save("a", OWNED);
    rows = [{ id: "99", shadeId: SHADE, status: "owned", quantity: 4, updatedAt: "merged" }];
    assert.equal(await takeBack("a"), "kept");
    assert.equal(list()[0].quantity, 4);
    rows = [];
    assert.equal(await takeBack("a"), "restored");
  });

  it("keeps a short list of refused names", async () => {
    for (let i = 0; i < 30; i += 1) await takeBack(`s${i}`);
    assert.equal(session.reviewSave.closed.length, 20);
    assert.equal(session.reviewSave.closed.at(-1), "s29");
  });
});
