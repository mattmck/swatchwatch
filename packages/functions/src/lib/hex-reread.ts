import { HEX_DETECTION_METHOD_VISION_DIRECT, type HexDetectionResult } from "./ai-color-detection";
import { provenanceFromDetection } from "./hex-provenance";
import { HEX_DETECTION_METHOD_VISION_SNAP } from "./hex-snap";

/**
 * Reads stored colors again with the AI model hex detection uses now (one paid call per shade),
 * for colors an earlier model gave. The model's own answer is stored: the snap step
 * (`lib/hex-snap.ts`) was built for gpt-4o-mini, and moves a stronger model's right answers to
 * skin tones (docs/agents/hexes-and-images.md).
 *
 * Only a shade another model read is asked about, so a repeat or resumed run costs nothing
 * for the ones already done. Store colors (`vendor_hex`) win over detected ones and are skipped.
 * Finishes are left alone.
 */

type Row = Record<string, unknown>;

export interface HexRereadShade {
  shadeId: number;
  name: string;
  storageUrl: string;
}

export interface HexRereadDeps {
  query: (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>;
  /** The deployment `read` asks, as stored in `shade.detected_hex_model`. */
  deployment: string;
  /** Another deployment of the same model (imports use a batch one): its colors are not read again. */
  sameModel?: string[];
  /** One AI call on the shade's photo; throws when the photo or the model cannot be reached. */
  read: (shade: HexRereadShade) => Promise<HexDetectionResult>;
  /** Parallel AI calls (default 6). */
  concurrency?: number;
}

export interface HexRereadOptions {
  afterShadeId: number;
  /** Shades per batch. */
  limit: number;
  /** Also read colors a photo confirmed (`vision-snap`), not only the unconfirmed ones. */
  includeConfirmed: boolean;
  /** Count only: no AI call and no write. */
  dryRun: boolean;
}

export interface HexRereadChange {
  shadeId: number;
  brand: string;
  name: string;
  from: string;
  to: string;
}

export interface HexRereadBatchResult {
  dryRun: boolean;
  deployment: string;
  /** Shades to read: one AI call each on a real run. */
  scanned: number;
  /** AI calls that gave a color. */
  read: number;
  /** Shades that got another hex. */
  updated: number;
  /** Shades whose color stays: the same answer, or changed by somebody else meanwhile. */
  unchanged: number;
  /** Every change of the batch: the old hex is stored nowhere else, so this list is the way back. */
  changes: HexRereadChange[];
  /** No color in the answer, an unreachable photo or model, or a failed write; the color stays. */
  failures: { shadeId: number; error: string }[];
  /** Pass as `afterShadeId` for the next batch; null when the scan is finished. */
  nextAfterShadeId: number | null;
}

/** From this many shades on, a batch in which every call threw is an outage, not bad photos. */
const OUTAGE_MIN_SHADES = 5;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** One keyset batch over `shade_id`. */
export async function runHexRereadBatch(deps: HexRereadDeps, options: HexRereadOptions): Promise<HexRereadBatchResult> {
  const methods = options.includeConfirmed
    ? [HEX_DETECTION_METHOD_VISION_DIRECT, HEX_DETECTION_METHOD_VISION_SNAP]
    : [HEX_DETECTION_METHOD_VISION_DIRECT];
  // The photo is the one the polish list shows (SWATCH_IMAGE_JOIN in functions/polishes.ts), and
  // only a store's own: a user's private picture is never sent.
  const { rows } = await deps.query(
    `SELECT s.shade_id::text AS "shadeId",
            COALESCE(b.name_canonical, '') AS brand,
            COALESCE(s.shade_name_canonical, '') AS name,
            s.detected_hex AS hex,
            s.detected_hex_method AS method,
            img.storage_url AS "storageUrl"
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id
     JOIN LATERAL (
       SELECT ia.storage_url
       FROM swatch sw
       JOIN image_asset ia ON ia.image_id = sw.image_id_original
       WHERE sw.shade_id = s.shade_id AND ia.owner_type = 'source'
       ORDER BY COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id DESC
       LIMIT 1
     ) img ON true
     WHERE s.shade_id > $1
       AND s.status = 'active'
       AND s.product_category = 'color'
       AND s.vendor_hex IS NULL
       AND s.detected_hex IS NOT NULL
       AND (s.detected_hex_model IS NULL OR s.detected_hex_model <> ALL($3::text[]))
       AND s.detected_hex_method = ANY($4::text[])
     ORDER BY s.shade_id
     LIMIT $2`,
    [options.afterShadeId, options.limit, [deps.deployment, ...(deps.sameModel ?? [])], methods]
  );

  const result: HexRereadBatchResult = {
    dryRun: options.dryRun,
    deployment: deps.deployment,
    scanned: rows.length,
    read: 0,
    updated: 0,
    unchanged: 0,
    changes: [],
    failures: [],
    nextAfterShadeId: rows.length === options.limit ? Number(rows[rows.length - 1].shadeId) : null,
  };
  if (options.dryRun) return result;

  let threw = 0;
  const reread = async (row: Row) => {
    const shadeId = Number(row.shadeId);
    const from = String(row.hex);
    let detection: HexDetectionResult;
    try {
      detection = await deps.read({ shadeId, name: String(row.name), storageUrl: String(row.storageUrl) });
    } catch (error) {
      threw += 1;
      result.failures.push({ shadeId, error: message(error) });
      return;
    }
    if (!detection.hex) {
      result.failures.push({ shadeId, error: "the model saw no color in the photo" });
      return;
    }
    result.read += 1;
    const { confidence, method, model, promptVersion } = provenanceFromDetection(detection);
    let written: { rows: Row[] };
    try {
      // Only if nobody changed it since the SELECT. An equal hex is written too: the model name
      // is what keeps the next run from paying for this shade again.
      written = await deps.query(
        `UPDATE shade
         SET detected_hex = $2, detected_hex_confidence = $3, detected_hex_method = $4,
             detected_hex_model = $5, detected_hex_prompt_version = $6,
             detected_hex_at = now(), updated_at = now()
         WHERE shade_id = $1 AND detected_hex = $7 AND detected_hex_method = $8
         RETURNING shade_id`,
        [shadeId, detection.hex, confidence, method, model, promptVersion, from, String(row.method)]
      );
    } catch (error) {
      // The other rows of the batch are written: a rejected batch would lose their old hexes.
      result.failures.push({ shadeId, error: `write failed: ${message(error)}` });
      return;
    }
    if (written.rows.length === 0 || detection.hex.toUpperCase() === from.toUpperCase()) {
      result.unchanged += 1;
      return;
    }
    result.updated += 1;
    result.changes.push({ shadeId, brand: String(row.brand), name: String(row.name), from, to: detection.hex });
  };

  const queue = [...rows];
  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency ?? 6) }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) await reread(row);
    })
  );
  if (rows.length >= OUTAGE_MIN_SHADES && threw === rows.length) {
    throw new Error(`Every read failed; nothing was changed. First error: ${result.failures[0].error}`);
  }
  result.changes.sort((a, b) => a.shadeId - b.shadeId);
  result.failures.sort((a, b) => a.shadeId - b.shadeId);
  return result;
}
