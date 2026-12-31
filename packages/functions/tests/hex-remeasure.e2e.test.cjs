/**
 * Measuring stored colors again (`lib/hex-remeasure.ts`, #1129) and reading them again with another AI
 * model (`lib/hex-reread.ts`, #1164), with the removal of a stand-in picture's color and the copy of colors
 * from another environment (`lib/hex-copy.ts`, #1178), beside the colors somebody decided: a vendor hex from a label or a
 * review (`manual_label`), a user's pick, and the two colors of a thermal (#1070).
 * Needs a migrated Postgres only; no photo is read and no AI is asked. Each case runs in a transaction that
 * is rolled back, but for the last two of the re-measure and of the re-read job: they need two connections,
 * so they save their rows and remove them. The removal and the copy have no such case: theirs save the check
 * between the read and the write on one connection (the order of lock and write is in the unit tests).
 * Other suites write to the same database meanwhile, so each case looks at its own rows only.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");
const { runHexRemeasureBatch } = require("../dist/lib/hex-remeasure");
const { runHexRereadBatch, SHARED_PHOTO_MIN_SHADES } = require("../dist/lib/hex-reread");
const { applyHexCopy } = require("../dist/lib/hex-copy");
const { readExtraColor } = require("../dist/lib/extra-color");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const GUESSED = "#A500B5";
const MEASURED = "#5A0227";
const PINK = "#F4C2C2";
const PHOTO = [
  { hex: "#FFFFFF", fraction: 0.5005 },
  { hex: MEASURED, fraction: 0.1548 },
];
const REREAD = "#D97AE0";
const MODEL = "another-model";

/** Both jobs, with `look` in place of the photo: it gets the storage URL and may do something meanwhile. */
const REMEASURE = {
  name: "re-measure",
  becomes: MEASURED,
  method: "vision-snap",
  run: (deps, look, options) =>
    runHexRemeasureBatch({ ...deps, measure: async (url) => (await look(url), PHOTO), concurrency: 1 }, options),
};
const REREAD_JOB = {
  name: "re-read",
  becomes: REREAD,
  method: "vision-direct",
  run: (deps, look, options) =>
    runHexRereadBatch(
      {
        ...deps,
        deployment: MODEL,
        read: async ({ storageUrl }) => {
          await look(storageUrl);
          return { hex: REREAD, confidence: 0.9, finishes: [], provider: "azure-openai", method: "vision-direct", model: MODEL, promptVersion: "test" };
        },
        concurrency: 1,
      },
      { ...options, includeConfirmed: true }
    ),
};

let db = null;
let unavailable = null;

before(async () => {
  const { Client } = require("pg");
  let client;
  try {
    client = new Client({ ...pgConfig(), connectionTimeoutMillis: 5000 });
    await client.connect();
    await client.query("SELECT 1 FROM shade_extra_color LIMIT 1");
    db = client;
  } catch (error) {
    await client?.end().catch(() => {});
    unavailable = `Postgres is not reachable or not migrated: ${error.message}`;
  }
});
after(() => db?.end());

function dbTest(name, run) {
  test(name, async (t) => {
    if (!db) {
      if (REQUIRE_HOST) assert.fail(unavailable);
      return t.skip(unavailable);
    }
    await db.query("BEGIN");
    try {
      await run();
    } finally {
      await db.query("ROLLBACK");
    }
  });
}

const insert = async (sql, params) => (await db.query(sql, params)).rows[0].id;

const brandOf = (name) => `__TEST__ Remeasure ${name} ${RUN}`;
const photoOf = (id) => `remeasure-${id}-${RUN}`;

/** A catalog polish whose detected color no photo confirmed, with a photo of the store `sourceId`. */
async function shade(name, columns = {}, sourceId = 1) {
  const brand = await insert(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id::text AS id`, [brandOf(name)]);
  const all = {
    brand_id: brand,
    shade_name_canonical: name,
    status: "active",
    detected_hex: GUESSED,
    detected_hex_method: "vision-direct",
    ...columns,
  };
  const names = Object.keys(all);
  const places = names.map((_, index) => `$${index + 1}`);
  const id = await insert(
    `INSERT INTO shade (${names.join(", ")}) VALUES (${places.join(", ")}) RETURNING shade_id::text AS id`,
    Object.values(all)
  );
  const image = await insert(
    `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('source', $1, $2) RETURNING image_id::text AS id`,
    [sourceId, photoOf(id)]
  );
  await db.query(`INSERT INTO swatch (shade_id, swatch_type, image_id_original) VALUES ($1, 'source_product', $2)`, [
    id,
    image,
  ]);
  return id;
}

const person = (id) =>
  insert(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id::text AS id`, [`remeasure-${id}-${RUN}`]);

/** A second color, checked beside `firstHex`, or by nobody when that is null. */
async function secondColor(id, firstHex, { client = db, admin } = {}) {
  admin ??= await person(id);
  await client.query(
    `INSERT INTO shade_extra_color (shade_id, position, hex, role, set_by_user_id, checked_at, checked_by_user_id, checked_first_hex)
     VALUES ($1, 1, $2, 'warm', $3, $4, $5, $6)`,
    [id, PINK, admin, firstHex && new Date(), firstHex && admin, firstHex]
  );
}

const stored = async (id) =>
  (await db.query(`SELECT to_jsonb(s) - 'updated_at' - 'hex_agreement' AS shade FROM shade s WHERE shade_id = $1`, [id])).rows[0].shade;
const extraRow = async (id) => (await db.query(`SELECT * FROM shade_extra_color WHERE shade_id = $1`, [id])).rows;
const inventoryOf = async (id) => (await db.query(`SELECT * FROM user_inventory_item WHERE shade_id = $1`, [id])).rows;
/** The new colors of these shades, in the order given. */
const changesOf = (result, ...ids) =>
  ids.map((id) => result.changes.find(({ shadeId }) => shadeId === Number(id))?.to ?? null);
const checkedAt = async (id) => (await readExtraColor(db, id)).color.checkedAt;

const runFrom = (job, id, look = async () => {}) =>
  job.run({ query: (sql, params) => db.query(sql, params), transaction: (work) => work(db) }, look, {
    afterShadeId: Number(id) - 1,
    limit: 100,
    dryRun: false,
  });

for (const source of ["manual_label", "user", "vendor"]) {
  dbTest(`a ${source} color stays, and only the detected one below it changes`, async () => {
    const id = await shade(`Own ${source}`, { vendor_hex: "#4B1F47", vendor_hex_source: source });
    await db.query(`INSERT INTO user_inventory_item (user_id, shade_id, status, quantity) VALUES ($1, $2, 'owned', 2)`, [
      await person(id),
      id,
    ]);
    const was = await stored(id);
    const owned = await inventoryOf(id);
    assert.equal(owned.length, 1);
    assert.deepEqual(changesOf(await runFrom(REMEASURE, id), id), [MEASURED]);
    // The OKLAB columns are generated from the color that is shown, so they stay too (`hex_agreement` compares both).
    assert.deepEqual(await stored(id), { ...was, detected_hex: MEASURED, detected_hex_method: "vision-snap" });
    assert.deepEqual(await inventoryOf(id), owned);
  });
}

for (const source of ["manual_label", "user", "vendor"]) {
  dbTest(`re-read: a polish with a ${source} color is not sent to the AI`, async () => {
    // No label row: a color typed in shade review is `manual_label` without one (#1158).
    const id = await shade(`Not read ${source}`, { vendor_hex: "#4B1F47", vendor_hex_source: source });
    const was = await stored(id);
    const reads = [];
    const result = await runFrom(REREAD_JOB, id, async (url) => reads.push(url));
    assert.equal(reads.includes(photoOf(id)), false);
    assert.deepEqual(changesOf(result, id), [null]);
    assert.deepEqual(await stored(id), was);
  });
}

dbTest("re-read: a color an admin typed while the AI was asked stays the checked one", async () => {
  const id = await shade("Typed meanwhile");
  await runFrom(REREAD_JOB, id, async (url) => {
    if (url !== photoOf(id)) return;
    await db.query(`UPDATE shade SET vendor_hex = '#4B1F47', vendor_hex_source = 'manual_label' WHERE shade_id = $1`, [id]);
  });
  const now = await stored(id);
  assert.deepEqual([now.vendor_hex, now.vendor_hex_source, now.vendor_hex_label_id], ["#4B1F47", "manual_label", null]);
  assert.equal(now.detected_hex, REREAD, "only the color below it changed");
});

for (const job of [REMEASURE, REREAD_JOB]) {
  dbTest(`${job.name}: a thermal whose two colors were checked keeps both and its check`, async () => {
    const id = await shade("Checked", { finishes: ["thermal"] });
    await secondColor(id, GUESSED);
    const was = [await stored(id), await extraRow(id)];
    assert.ok(await checkedAt(id), "the check counts before the run");
    assert.deepEqual(changesOf(await runFrom(job, id), id), [null]);
    assert.deepEqual([await stored(id), await extraRow(id)], was);
    assert.ok(await checkedAt(id));
  });

  dbTest(`${job.name}: a check made while the photo was being looked at holds too`, async () => {
    const id = await shade("Checked meanwhile", { finishes: ["thermal"] });
    const reads = [];
    const result = await runFrom(job, id, async (storageUrl) => {
      reads.push(storageUrl);
      if (reads.length === 1) await secondColor(id, GUESSED);
    });
    assert.equal(reads[0], photoOf(id), "the photo was looked at before the check stood in the way");
    assert.deepEqual(changesOf(result, id), [null]);
    assert.equal((await stored(id)).detected_hex, GUESSED);
    assert.ok(await checkedAt(id));
  });

  dbTest(`${job.name}: a thermal without a check that counts gets a new first color; its second is not touched`, async () => {
    const never = await shade("Never checked", { finishes: ["thermal"] });
    await secondColor(never, null);
    // Checked beside another first color, so the check no longer counts.
    const outdated = await shade("Checked before", { finishes: ["thermal"] });
    await secondColor(outdated, "#112233");
    const extras = [await extraRow(never), await extraRow(outdated)];
    assert.deepEqual(changesOf(await runFrom(job, never), never, outdated), [job.becomes, job.becomes]);
    assert.deepEqual([await extraRow(never), await extraRow(outdated)], extras);
    assert.deepEqual([await checkedAt(never), await checkedAt(outdated)], [null, null]);
  });

  /**
   * An admin's check (`checkThermalLabel`) locks the shade and writes only the second color. The job's write
   * waits for that lock and must then see what was saved under it (#1149).
   */
  for (const { name, checkedBeside, writes } of [
    { name: "a check saved while the job waits for the polish stops the job's write", checkedBeside: GUESSED, writes: false },
    { name: "a second color nobody checked does not stop a write that had to wait", checkedBeside: null, writes: true },
  ]) {
    test(`${job.name}: ${name}`, async (t) => {
      if (!db) {
        if (REQUIRE_HOST) assert.fail(unavailable);
        return t.skip(unavailable);
      }
      const { Client } = require("pg");
      const admin = new Client(pgConfig());
      const worker = new Client(pgConfig());
      const label = `Two connections ${job.name} ${checkedBeside ? "checked" : "unchecked"}`;
      let id;
      let sourceId;
      let adminId;
      let running;
      try {
        await Promise.all([admin.connect(), worker.connect()]);
        sourceId = await insert(
          `INSERT INTO data_source (name, source_type) VALUES ($1, 'api') RETURNING data_source_id::text AS id`,
          [`__TEST__ remeasure ${label} ${RUN}`]
        );
        id = await shade(label, { finishes: ["thermal"] }, sourceId);
        adminId = await person(id);
        const was = await stored(id);

        await admin.query("BEGIN");
        await admin.query(`SELECT 1 FROM shade WHERE shade_id = $1 FOR UPDATE`, [id]);
        await secondColor(id, checkedBeside, { client: admin, admin: adminId });

        let ended = false;
        running = job.run(
          {
            query: (sql, params) => worker.query(sql, params),
            // As `transaction` in lib/db.ts.
            transaction: async (work) => {
              await worker.query("BEGIN");
              try {
                const result = await work(worker);
                await worker.query("COMMIT");
                return result;
              } catch (error) {
                await worker.query("ROLLBACK");
                throw error;
              }
            },
          },
          async (storageUrl) => assert.equal(storageUrl, photoOf(id)),
          // One polish only: this run is not rolled back.
          { afterShadeId: Number(id) - 1, limit: 1, dryRun: false }
        ).finally(() => (ended = true));
        running.catch(() => {}); // awaited below
        let waits = false;
        for (let i = 0; i < 500 && !waits && !ended; i += 1) {
          const { rows } = await db.query(`SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waits`, [admin.processID, worker.processID]);
          waits = rows[0].waits;
          if (!waits) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.ok(waits, "the job's write waits for the admin's lock");
        await admin.query("COMMIT");

        const result = await running;
        assert.deepEqual(result.failures, []);
        assert.deepEqual(changesOf(result, id), [writes ? job.becomes : null]);
        const now = await stored(id);
        if (writes) assert.deepEqual([now.detected_hex, now.detected_hex_method, now.vendor_hex], [job.becomes, job.method, null]);
        else assert.deepEqual(now, was);
        const { hex, checkedAt } = (await readExtraColor(db, id)).color;
        assert.equal(hex, PINK);
        assert.equal(Boolean(checkedAt), Boolean(checkedBeside), "the check still counts, if there was one");
      } finally {
        // Ends the admin's transaction, so that the job's write is not left waiting.
        await admin.end().catch(() => {});
        await running?.catch(() => {});
        await worker.end().catch(() => {});
        if (id) {
          await db.query(`DELETE FROM swatch WHERE shade_id = $1`, [id]);
          await db.query(`DELETE FROM image_asset WHERE storage_url = $1`, [photoOf(id)]);
          await db.query(`DELETE FROM shade WHERE shade_id = $1`, [id]); // and its second color
        }
        await db.query(`DELETE FROM brand WHERE name_canonical = $1`, [brandOf(label)]);
        if (adminId) await db.query(`DELETE FROM app_user WHERE user_id = $1`, [adminId]);
        if (sourceId) await db.query(`DELETE FROM data_source WHERE data_source_id = $1`, [sourceId]);
      }
    });
  }
}

/**
 * Two more writers of the detected color came with `dev` (#1184, #1178). Each leaves a checked thermal
 * alone, also when the check is saved between its SELECT and its write.
 */
const withCheckAfterSelect = (id) => {
  let selects = 0;
  return async (sql, params) => {
    const answer = await db.query(sql, params);
    if (!/^\s*(WITH cleared|UPDATE|SELECT 1 FROM shade)/.test(sql) && (selects += 1) === 1) await secondColor(id, GUESSED);
    return answer;
  };
};

/** Enough polishes with one store picture for it to count as a stand-in; the first two are thermals. */
async function standIns(label) {
  const ids = [];
  for (let i = 0; i < SHARED_PHOTO_MIN_SHADES; i += 1) {
    ids.push(await shade(`${label} ${i}`, i < 2 ? { finishes: ["thermal"] } : {}));
  }
  await db.query(`UPDATE image_asset SET checksum_sha256 = $1 WHERE storage_url = ANY($2::text[])`, [
    `stand-in-${label}-${RUN}`,
    ids.map(photoOf),
  ]);
  return ids;
}

/** Other suites' polishes may lie between these ids: the run takes them too, and each case looks at its own. */
async function rereadStandIns(ids, query = (sql, params) => db.query(sql, params)) {
  const sent = [];
  const result = await runHexRereadBatch(
    {
      query,
      transaction: (work) => work(db),
      deployment: MODEL,
      read: async ({ shadeId, storageUrl }) => {
        sent.push(String(shadeId));
        return { hex: REREAD, confidence: 0.9, finishes: [], provider: "azure-openai", method: "vision-direct", model: MODEL, promptVersion: "test", storageUrl };
      },
      concurrency: 1,
    },
    { afterShadeId: Number(ids[0]) - 1, limit: 100, includeConfirmed: true, dryRun: false }
  );
  assert.deepEqual(sent.filter((id) => ids.includes(id)), [], "a stand-in picture is never sent to the model");
  const own = result.changes.filter(({ shadeId }) => ids.includes(String(shadeId)));
  assert.deepEqual(result.failures.filter(({ shadeId }) => ids.includes(String(shadeId))), []);
  return { cleared: own.filter(({ to }) => to === null).map(({ shadeId }) => String(shadeId)), changed: own.length };
}

dbTest("stand-in picture: the color read from it is removed, but not from a thermal whose two colors were checked", async () => {
  const ids = await standIns("Checked");
  const [checked, unchecked, ...plain] = ids;
  await secondColor(checked, GUESSED);
  await secondColor(unchecked, null);
  const was = [await stored(checked), await extraRow(checked)];
  const result = await rereadStandIns(ids);
  assert.deepEqual([result.cleared, result.changed], [[unchecked, ...plain], ids.length - 1]);
  assert.deepEqual([await stored(checked), await extraRow(checked)], was);
  assert.ok(await checkedAt(checked));
  for (const id of [unchecked, ...plain]) assert.equal((await stored(id)).detected_hex, null);
  assert.equal((await extraRow(unchecked))[0].hex, PINK, "the second color is not touched");
});

dbTest("stand-in picture: a check saved after the polishes were listed holds too", async () => {
  const ids = await standIns("Checked meanwhile");
  const result = await rereadStandIns(ids, withCheckAfterSelect(ids[0]));
  assert.deepEqual([result.cleared, result.changed], [ids.slice(1), ids.length - 1]);
  assert.equal((await stored(ids[0])).detected_hex, GUESSED);
  assert.ok(await checkedAt(ids[0]));
});

/** A store listing of the polish, as the copy matches by it; answers its `<source name>|<external id>`. */
async function listingOf(id) {
  const name = `__TEST__ copy ${id} ${RUN}`;
  const source = await insert(
    `INSERT INTO data_source (name, source_type) VALUES ($1, 'api') RETURNING data_source_id::text AS id`,
    [name]
  );
  const product = await insert(
    `INSERT INTO external_product (data_source_id, external_id, raw_json) VALUES ($1, $2, '{}') RETURNING external_product_id::text AS id`,
    [source, `p-${id}`]
  );
  await db.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [id, product]);
  return `${name}|p-${id}`;
}
const copied = (listing) => ({
  listings: [listing],
  hex: REREAD,
  confidence: 0.9,
  model: MODEL,
  promptVersion: "test",
  readAt: new Date().toISOString(),
});
const copyTo = (items, query = (sql, params) => db.query(sql, params)) =>
  applyHexCopy(query, items, false, (work) => work(db));

dbTest("color copy: a thermal whose two colors were checked keeps both and its check", async () => {
  const checked = await shade("Copy checked", { finishes: ["thermal"] });
  await secondColor(checked, GUESSED);
  const unchecked = await shade("Copy unchecked", { finishes: ["thermal"] });
  await secondColor(unchecked, null);
  const was = [await stored(checked), await extraRow(checked)];
  const result = await copyTo([copied(await listingOf(checked)), copied(await listingOf(unchecked))]);
  assert.deepEqual([result.updated, result.unchanged], [1, 1]);
  assert.deepEqual(changesOf(result, checked, unchecked), [null, REREAD]);
  assert.deepEqual([await stored(checked), await extraRow(checked)], was);
  assert.ok(await checkedAt(checked));
  assert.equal((await extraRow(unchecked))[0].hex, PINK, "the second color is not touched");
});

dbTest("color copy: a check saved after the polishes were matched holds too", async () => {
  const id = await shade("Copy checked meanwhile", { finishes: ["thermal"] });
  const result = await copyTo([copied(await listingOf(id))], withCheckAfterSelect(id));
  assert.deepEqual([result.updated, result.unchanged], [0, 1]);
  assert.equal((await stored(id)).detected_hex, GUESSED);
  assert.ok(await checkedAt(id));
});
