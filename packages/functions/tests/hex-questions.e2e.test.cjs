/**
 * Ingestion does not pay twice for one picture (lib/hex-questions.ts): the real materializer and the real
 * SQL on a real Postgres, with a stand-in for the model, the batch API and blob storage that counts what it
 * is asked. Removes its own rows. Connection and skip rules as in concurrent-ingestion.e2e.test.cjs.
 */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
} catch {
  settings = {};
}
for (const [key, value] of Object.entries(settings)) if (/^PG/.test(key)) process.env[key] ??= value;
delete process.env.AZURE_STORAGE_CONNECTION;
process.env.HEX_DETECTION_DELAY_MS = "0";

/** Replaces some exports of a compiled module, keeping the rest. */
function stub(file, overrides) {
  const resolved = require.resolve(path.join(__dirname, "../dist/lib", file));
  const real = require(resolved);
  require.cache[resolved].exports = { ...real, ...overrides };
}

let answer;
let picture;
const asked = { sync: 0, batches: [] };
stub("ai-color-detection.js", {
  detectHexWithAzureOpenAI: async () => {
    asked.sync += 1;
    return answer();
  },
});
stub("azure-openai-batch.js", {
  submitVisionHexBatch: async (requests) => {
    asked.batches.push(requests.map(({ customId }) => customId));
    return { batchId: `batch-${asked.batches.length}`, inputFileId: "in", requestCount: requests.length, submittedAt: new Date().toISOString(), deployment: "d", promptVersion: "p" };
  },
});
stub("blob-storage.js", {
  ensureContainer: async () => {},
  uploadSourceImageToBlob: async () => ({ storageUrl: `https://img.example/${picture}.png`, checksumSha256: picture }),
});

const { query, closePool } = require("../dist/lib/db");
const { materializeHoloTacoRecords, upsertExternalProducts } = require("../dist/lib/ingestion-repo");
const { settleBatchedHexes } = require("../dist/lib/hex-questions");

// `__TEST__`: the account-deletion suite, which runs at the same time, leaves such rows out of its check.
const tag = `__TEST__hexq-${process.pid}-${Date.now()}`;
const noColor = { hex: null, confidence: null, finishes: null, usage: null, provider: "azure-openai", foundNone: true };
after(() => closePool());

test("a picture is paid for once", async (t) => {
  try {
    await query("SELECT 1", []);
  } catch (error) {
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but Postgres is not reachable (${error.message})`);
    return t.skip(`Postgres is not reachable (${error.message})`);
  }
  const source = (
    await query(`INSERT INTO data_source (name, source_type, metadata) VALUES ($1, 'api', '{}') RETURNING data_source_id::int AS id`, [tag])
  ).rows[0].id;
  const newJob = async () =>
    (await query(`INSERT INTO ingestion_job (data_source_id, job_type) VALUES ($1, 'bulk_sync') RETURNING ingestion_job_id::int AS id`, [source])).rows[0].id;
  const run = async (name, options = {}) => {
    // A store gives a new picture a new address; one at a known address is not downloaded again.
    const image = `https://store.example/${name}-${picture}.jpg`;
    const records = [
      {
        externalId: `${tag}-${name}`,
        gtin: null,
        raw: { title: name },
        normalized: {
          source: "Test", brand: tag, name, rawTitle: name, productType: "Nail Polish", productCategory: "color", tags: [],
          finishes: [], collections: [], images: [{ url: image, alt: null, position: 1 }], imageUrls: [image], primaryImageUrl: image,
        },
      },
    ];
    const before = asked.sync + asked.batches.length;
    await upsertExternalProducts(source, records);
    const metrics = await materializeHoloTacoRecords(source, records, { sourceKind: "brand", sourceName: tag, detectHexFromImage: true, ...options });
    return { calls: asked.sync + asked.batches.length - before, metrics };
  };
  const id = (name) => `${tag}-${name}`;

  try {
    await t.test("answered without a color: asked again only for a new picture or with overwrite", async () => {
      picture = "first";
      answer = async () => noColor;
      assert.equal((await run("Unreadable")).calls, 1);
      const again = await run("Unreadable");
      assert.equal(again.calls, 0);
      assert.equal(again.metrics.hexDetectionSkippedAsked, 1);
      assert.equal((await run("Unreadable", { overwriteDetectedHex: true })).calls, 1);
      picture = "second";
      assert.equal((await run("Unreadable")).calls, 1);
      assert.equal((await run("Unreadable")).calls, 0);
    });

    await t.test("a failed call and a missing configuration are no answer", async () => {
      picture = "third";
      answer = async () => {
        throw new Error("503");
      };
      assert.equal((await run("Outage")).calls, 1);
      answer = async () => ({ ...noColor, provider: "none", foundNone: undefined });
      assert.equal((await run("Outage")).calls, 1);
      answer = async () => ({ ...noColor, foundNone: false });
      assert.equal((await run("Outage")).calls, 1);
      answer = async () => noColor;
      assert.equal((await run("Outage")).calls, 1, "an empty answer was not remembered");
      assert.equal((await run("Outage")).calls, 0);
    });

    await t.test("a worker restarted after it submitted a batch does not submit it again", async () => {
      picture = "fourth";
      const jobId = await newJob();
      const batch = { jobId, useBatchForHexDetection: true, batchMinImages: 1 };
      const saved = [];
      await assert.rejects(
        run("Batched", { ...batch, onAiBatchSubmitted: async (entry) => { saved.push(entry.batchId); throw new Error("killed here"); } }),
        /killed here/
      ).catch(() => {});
      assert.equal(saved.length, 1, "the batch id is handed over as soon as there is one");
      asked.batches.length = 0;
      assert.equal((await run("Batched", batch)).calls, 1);
      assert.equal((await run("Batched", batch)).calls, 0);
      assert.equal((await run("Batched", { ...batch, overwriteDetectedHex: true })).calls, 0, "it is still on its way");

      await settleBatchedHexes(source, { unread: [], settled: [id("Batched")] });
      assert.equal((await run("Batched", batch)).calls, 1, "its request failed, so it may be asked again");
      await settleBatchedHexes(source, { unread: [id("Batched")], settled: [] });
      assert.equal((await run("Batched", batch)).calls, 0, "it came back without a color");
    });

    await t.test("a batch whose job has ended is not waited for", async () => {
      picture = "fifth";
      const jobId = await newJob();
      const batch = { jobId, useBatchForHexDetection: true, batchMinImages: 1 };
      assert.equal((await run("Dead", batch)).calls, 1);
      for (const status of ["failed", "cancelled", "succeeded"]) {
        await query(`UPDATE ingestion_job SET status = 'running' WHERE ingestion_job_id = $1`, [jobId]);
        assert.equal((await run("Dead", batch)).calls, 0, "the job is alive");
        await query(`UPDATE ingestion_job SET status = $2 WHERE ingestion_job_id = $1`, [jobId, status]);
        assert.equal((await run("Dead", batch)).calls, 1, status);
      }
    });
  } finally {
    const shades = `(SELECT shade_id FROM shade WHERE brand_id IN (SELECT brand_id FROM brand WHERE name_canonical = $1))`;
    for (const sql of [`DELETE FROM swatch WHERE shade_id IN ${shades}`, `DELETE FROM shade_source_product WHERE shade_id IN ${shades}`, `DELETE FROM shade_alias WHERE shade_id IN ${shades}`, `DELETE FROM shade WHERE shade_id IN ${shades}`, `DELETE FROM brand WHERE name_canonical = $1`]) {
      await query(sql, [tag]).catch(() => {});
    }
    await query(`DELETE FROM image_asset WHERE owner_type = 'source' AND owner_id = $1`, [source]).catch(() => {});
    await query(`DELETE FROM external_product WHERE data_source_id = $1`, [source]).catch(() => {});
    await query(`DELETE FROM ingestion_job WHERE data_source_id = $1`, [source]).catch(() => {});
    await query(`DELETE FROM data_source WHERE data_source_id = $1`, [source]).catch(() => {});
  }
});
