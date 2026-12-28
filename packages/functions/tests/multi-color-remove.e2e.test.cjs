/**
 * Taking a thermal's second color away, correcting it, and the Undo of each (#1070), against a live host
 * and its Postgres. The first color is somebody's decision too: none of this may touch it, or promote a
 * color nobody picked. Creates its own admin, brand and shades. Skips as multi-color.e2e.test.cjs does.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
const BLUE = "#C0E0F0";

let db = null;
let unavailable = null;
let admin;
let brandId;

async function api(route, method = "GET", body) {
  const response = await fetch(`${BASE}/hex-labels-admin${route}`, {
    method,
    headers: { Authorization: `Bearer dev:${admin}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}
const ok = (res) => {
  assert.ok(res.status < 300, `${res.status} ${JSON.stringify(res.json)}`);
  return res.json;
};

/** Everything a shade's two colors rest on, as stored. */
async function stored(id) {
  const { rows } = await db.query(
    `SELECT jsonb_build_object('hex', s.vendor_hex, 'source', s.vendor_hex_source, 'label', s.vendor_hex_label_id,
              'by', s.vendor_hex_set_by_user_id, 'at', s.vendor_hex_set_at, 'previous', s.vendor_hex_previous) AS first,
            (SELECT to_jsonb(x) - 'oklab_l' - 'oklab_a' - 'oklab_b' FROM shade_extra_color x WHERE x.shade_id = s.shade_id) AS extra,
            (SELECT jsonb_build_object('hex', l.hex, 'meta', l.label_meta) FROM color_training_sample l
              WHERE l.shade_id = s.shade_id AND l.source_type = 'manual') AS label
     FROM shade s WHERE s.shade_id = $1`,
    [id]
  );
  return rows[0];
}
const audits = async (id) =>
  Number((await db.query(`SELECT count(*) FROM admin_audit_event WHERE changes->>'shadeId' = $1`, [String(id)])).rows[0].count);

async function shade(name, { vendorHex = null, source = vendorHex && "vendor", detectedHex = null, finishes = ["thermal"] } = {}) {
  const { rows } = await db.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, finish, finishes, status, vendor_hex, vendor_hex_source, detected_hex)
     VALUES ($1, $2, $3, $4, 'active', $5, $6, $7) RETURNING shade_id::text AS id`,
    [brandId, `${name} ${RUN}`, finishes[0], finishes, vendorHex, source, detectedHex]
  );
  return rows[0].id;
}
/** As a merge leaves it: a second color no label of this shade gave. */
const merged = (id) =>
  db.query(
    `INSERT INTO shade_extra_color (shade_id, position, hex, role, set_by_user_id, set_at, checked_at, checked_by_user_id)
     VALUES ($1, 1, $2, 'warm', $3, now() - interval '3 days', now() - interval '1 day', $3)`,
    [id, BLUE, admin]
  );
const plain = async (id, hex) => {
  const { label } = ok(await api("/labels", "POST", { shadeId: id, hex, method: "manual" }));
  ok(await api(`/labels/${label.trainingSampleId}/promote`, "POST"));
};
const undoOf = (id, { undoId }) => async () => ok(await api(`/shades/${id}/two-colors/undo`, "POST", { undoId }));
const save = async (id, request) => undoOf(id, ok(await api(`/shades/${id}/two-colors`, "PUT", { method: "manual", ...request })));
const remove = async (id) => undoOf(id, ok(await api(`/shades/${id}/two-colors`, "DELETE")));
const stateOf = async (id) => {
  for (const state of ["todo", "no-picture", "labeled"]) {
    const item = ok(await api(`/thermals?state=${state}&search=${encodeURIComponent(RUN)}`)).items.find(({ shadeId }) => shadeId === id);
    if (item) return { state, ...item };
  }
  return null;
};

before(async () => {
  try {
    await fetch(`${BASE}/config/flags`, { signal: AbortSignal.timeout(5000) });
    const { Pool } = require("pg");
    const pool = new Pool({ ...pgConfig(), max: 4 });
    await pool.query("SELECT 1");
    db = pool;
  } catch (error) {
    unavailable = `the host or Postgres cannot be reached (${error.message})`;
    return;
  }
  const external = `e2e-thermal-remove-${RUN}`;
  admin = Number((await db.query(
    `INSERT INTO app_user (external_id, handle, email, role) VALUES ($1, $1, $1 || '@example.test', 'admin') RETURNING user_id`, [external]
  )).rows[0].user_id);
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [admin, external]);
  brandId = (await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id`, [`__TEST__REMOVE__${RUN}`])).rows[0].brand_id;
});

after(async () => {
  if (!db) return;
  await db.query(`DELETE FROM admin_audit_event WHERE actor_user_id = $1`, [admin]);
  await db.query(`DELETE FROM color_training_sample WHERE shade_id IN (SELECT shade_id FROM shade WHERE brand_id = $1)`, [brandId]);
  await db.query(`DELETE FROM swatch WHERE shade_id IN (SELECT shade_id FROM shade WHERE brand_id = $1)`, [brandId]);
  await db.query(`DELETE FROM shade WHERE brand_id = $1`, [brandId]);
  await db.query(`DELETE FROM brand WHERE brand_id = $1`, [brandId]);
  await db.query(`DELETE FROM app_user WHERE user_id = $1`, [admin]);
  await db.end();
});

function scenario(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
      return t.skip(unavailable);
    }
    return run(t);
  });
}

/** Remove takes only the second color, off the shade and its label, in one audit row; its Undo puts all of it back. */
async function removesAndRestores(id) {
  const was = await stored(id);
  const count = await audits(id);
  const undo = await remove(id);
  const without = await stored(id);
  assert.deepEqual(without.first, was.first, "the first color stays exactly as it was");
  assert.equal(without.extra, null, "the second color is gone from the shade");
  assert.equal(without.label?.meta?.extraColor ?? null, null, "and from its label");
  assert.equal(await audits(id), count + 1);
  await undo();
  assert.deepEqual(await stored(id), was, "exactly what was there");
  assert.equal(await audits(id), count + 2);
}

scenario("(a) a first color promoted in the plain labeler stays when the second one is removed", async () => {
  const id = await shade("Promoted first", { vendorHex: "#50244C" });
  await plain(id, PLUM);
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await removesAndRestores(id);
});

scenario("(b) a second color a merge brought is removed, not the promoted first one", async () => {
  const id = await shade("Merged second", { vendorHex: "#50244C" });
  await merged(id);
  await plain(id, PLUM);
  await removesAndRestores(id);
});

scenario("(c) a corrected merged color is removed for good, and does not come back", async () => {
  const id = await shade("Corrected", { detectedHex: PLUM });
  await merged(id);
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await removesAndRestores(id);
  await remove(id);
  assert.equal((await stateOf(id)).state, "no-picture", "back among those without a second color");
});

scenario("(d) no Undo makes a color the brand's that nobody picked", async () => {
  const id = await shade("Detected first", { detectedHex: PLUM });
  await merged(id);
  await removesAndRestores(id);
  const was = await stored(id);
  const undo = await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  assert.equal((await stored(id)).first.source, "manual_label");
  await undo();
  assert.deepEqual(await stored(id), was, "the save is undone: no label, no promotion, the merged color with its check");
});

scenario("an Undo is refused once somebody changed the colors again, and works once", async () => {
  const id = await shade("Changed again", { vendorHex: PLUM });
  const undo = await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "cold" } });
  await assert.rejects(undo, /409.*changed since/);
  const undoRemove = await remove(id);
  await undoRemove();
  await assert.rejects(undoRemove, /409/);
  assert.equal((await stored(id)).extra.role, "cold");
  assert.equal(ok(await api(`/shades/${await shade("Plain")}/two-colors`, "DELETE")).undoId, null, "nothing to remove");
});

scenario("a store's color that came in under the promoted one is what an Undo gives back", async () => {
  const id = await shade("Store moved on", { vendorHex: "#50244C" });
  const undo = await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await db.query(`UPDATE shade SET vendor_hex_previous = '#112233' WHERE shade_id = $1`, [id]);
  await undo();
  const { first, extra, label } = await stored(id);
  assert.deepEqual([first.hex, first.source, first.previous, extra, label], ["#112233", "vendor", null, null, null]);
});

scenario("a removed second color does not come back through the plain labeler", async () => {
  const id = await shade("Stays removed", { vendorHex: "#50244C" });
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await remove(id);
  await plain(id, "#F0B8B8"); // also not "almost the same" as a color nobody sees any more
  const { first, extra } = await stored(id);
  assert.deepEqual([first.hex, extra], ["#F0B8B8", null]);
});

scenario("a polish that was no thermal after all can be promoted, and drops the second color", async () => {
  const id = await shade("No thermal", { vendorHex: "#50244C" });
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  await db.query(`UPDATE shade SET finishes = ARRAY['creme'], finish = 'creme' WHERE shade_id = $1`, [id]);
  const labelId = (await db.query(`SELECT training_sample_id FROM color_training_sample WHERE shade_id = $1`, [id])).rows[0].training_sample_id;
  ok(await api(`/labels/${labelId}/promote`, "POST"));
  assert.equal((await stored(id)).extra, null, "Promote alone leaves the label's second color out");
  await plain(id, "#55204F");
  const { extra, label } = await stored(id);
  assert.deepEqual([extra, label.meta.extraColor ?? null], [null, null]);
});

scenario("the plain labeler says why a color almost the same as the second one is refused", async () => {
  const id = await shade("Too close", { vendorHex: PLUM });
  await save(id, { hex: PLUM, extraColor: { hex: PINK, role: "warm" } });
  const res = await api("/labels", "POST", { shadeId: id, hex: "#F3C0C0" });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /almost the polish's warm color, #F4C2C2, picked under Thermals/);
});

scenario("the picture of either color is safe from the gallery cleanup", async () => {
  const { protectedSwatchSql, pruneStaleGallerySwatches } = require("../dist/lib/gallery-dedupe");
  const id = await shade("Two pictures", { vendorHex: PLUM });
  const pictures = [];
  try {
    for (const n of [1, 2, 3]) {
      const { rows } = await db.query(
        `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256) VALUES ('source', 1, $1, $1) RETURNING image_id::text AS id`,
        [`https://cdn.example.test/${RUN}-${n}.png`]
      );
      pictures.push(rows[0].id);
      await db.query(`INSERT INTO swatch (shade_id, image_id_original, swatch_type) VALUES ($1, $2, 'source_gallery')`, [id, rows[0].id]);
    }
    await save(id, { hex: PLUM, imageId: pictures[0], extraColor: { hex: PINK, role: "warm", imageId: pictures[1] } });
    const { rows } = await db.query(
      `SELECT image_id_original::text AS id, ${protectedSwatchSql("sw")} AS safe FROM swatch sw WHERE shade_id = $1 ORDER BY image_id_original`, [id]
    );
    assert.deepEqual(rows.map((row) => row.safe), [true, true, false]);
    await pruneStaleGallerySwatches(db, { shadeId: Number(id), dataSourceId: 1, externalId: "x", keepImageIds: [] });
    const left = await db.query(`SELECT image_id_original::text AS id FROM swatch WHERE shade_id = $1 ORDER BY image_id_original`, [id]);
    assert.deepEqual(left.rows.map((row) => row.id), pictures.slice(0, 2));
  } finally {
    await db.query(`DELETE FROM color_training_sample WHERE shade_id = $1`, [id]);
    await db.query(`DELETE FROM swatch WHERE shade_id = $1`, [id]);
    await db.query(`DELETE FROM image_asset WHERE image_id = ANY($1::bigint[])`, [pictures]);
  }
});

scenario("a check ends when the first color changes, whatever changed it, and two that became one are to label again", async () => {
  const id = await shade("Moves", { detectedHex: PLUM });
  await merged(id);
  const seen = { displayHex: PLUM, extraHex: BLUE, role: "warm" };
  ok(await api(`/shades/${id}/checked`, "POST", seen));
  assert.ok((await stateOf(id)).extraColor.checkedAt);
  // As a detection run writes it: no route of ours is involved.
  await db.query(`UPDATE shade SET detected_hex = '#6B2F27' WHERE shade_id = $1`, [id]);
  const moved = await stateOf(id);
  assert.deepEqual([moved.state, moved.extraColor.checkedAt, moved.extraColor.checkedBy, moved.nearlySame], ["labeled", null, null, false]);
  await db.query(`UPDATE shade SET detected_hex = '#BFDFEE' WHERE shade_id = $1`, [id]);
  const same = await stateOf(id);
  assert.deepEqual([same.state, same.nearlySame], ["todo", true]);

  // The plain labeler's "Undo promotion" gives the first color back, so the check goes too.
  const other = await shade("Demoted", { vendorHex: "#50244C" });
  await merged(other);
  await plain(other, PLUM);
  ok(await api(`/shades/${other}/checked`, "POST", seen));
  ok(await api(`/shades/${other}/promotion`, "DELETE"));
  const demoted = await stateOf(other);
  assert.deepEqual([demoted.displayHex, demoted.extraColor.hex, demoted.extraColor.checkedAt], ["#50244C", BLUE, null]);
});
