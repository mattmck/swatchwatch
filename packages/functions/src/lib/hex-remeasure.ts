import { thermalCheckHoldsSql } from "./extra-color";
import { isGreyHex, snapDetectionToCandidates, HEX_DETECTION_METHOD_VISION_SNAP } from "./hex-snap";
import { HEX_DETECTION_METHOD_VISION_DIRECT } from "./ai-color-detection";
import type { SnapCandidate } from "./hex-snap";
import { isMeasuredFromBackdrop } from "./polish-backdrop";

/**
 * Re-measures stored `shade.detected_hex` values with today's snap rules (`lib/hex-snap.ts`), from
 * the shade's own catalog photo and without an AI call:
 *
 *  - `vision-direct` rows are the ones no color in the photo confirmed, and hold the model's own
 *    answer, so the snap step can simply run again;
 *  - `vision-snap` rows are only read when they are grey, the one stored result the newer rules
 *    correct (a colored bottle read as its shadow);
 *  - colors measured from the polish behind the bottle (`lib/polish-backdrop.ts`) are left alone:
 *    the bottle or a reflection in the same photo could replace them.
 *
 * It writes `detected_hex` only: never `vendor_hex` (a store's, a user's or a checked color), never the
 * second color of a thermal. A thermal whose two colors an admin checked is left out: its first color can
 * be the detected one, and a new one there would undo the check (#1070).
 */

type Row = Record<string, unknown>;
type Queryable = { query: (sql: string, params: unknown[]) => Promise<{ rows: Row[] }> };

export interface HexRemeasureDeps {
  query: Queryable["query"];
  transaction: <T>(work: (client: Queryable) => Promise<T>) => Promise<T>;
  /** Colors measured in the image behind a storage URL; throws when it cannot be read. */
  measure: (storageUrl: string) => Promise<SnapCandidate[]>;
  /** Parallel image reads (default 6). */
  concurrency?: number;
}

export interface HexRemeasureOptions {
  afterShadeId: number;
  /** Shades per batch. */
  limit: number;
  /** Report only; false writes the new hexes. */
  dryRun: boolean;
}

export interface HexRemeasureChange {
  shadeId: number;
  brand: string;
  name: string;
  from: string;
  to: string;
  rule: "distance" | "hue" | "color_over_grey";
}

export interface HexRemeasureBatchResult {
  dryRun: boolean;
  /** Color shades with a detected hex and a catalog photo looked at. */
  scanned: number;
  /** Shades whose photo was measured; confirmed colors other than grey are not read again. */
  measured: number;
  /** Shades that get (dry run: would get) a new detected hex. */
  updated: number;
  /** Measured, and the stored hex stays. */
  unchanged: number;
  unreadableImages: number;
  /** Every change of the batch: the old hex is stored nowhere else, so this list is the way back. */
  changes: HexRemeasureChange[];
  /** Photos that could not be read, and writes that failed ("write failed: …"); the batch goes on. */
  failures: { shadeId: number; error: string }[];
  /** Pass as `afterShadeId` for the next batch; null when the scan is finished. */
  nextAfterShadeId: number | null;
}

/** One keyset batch over `shade_id`. Idempotent: a re-measured shade measures the same again. */
export async function runHexRemeasureBatch(
  deps: HexRemeasureDeps,
  options: HexRemeasureOptions
): Promise<HexRemeasureBatchResult> {
  // The photo is the one the polish list shows (SWATCH_IMAGE_JOIN in functions/polishes.ts), and
  // only a store's own: a user's private picture is never read.
  const { rows } = await deps.query(
    `SELECT s.shade_id::text AS "shadeId",
            COALESCE(b.name_canonical, '') AS brand,
            COALESCE(s.shade_name_canonical, '') AS name,
            s.detected_hex AS hex,
            s.detected_hex_method AS method,
            s.detected_hex_prompt_version AS "promptVersion",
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
       AND s.product_category = 'color'
       AND s.detected_hex IS NOT NULL
       AND s.detected_hex_method = ANY($3::text[])
       AND NOT ${thermalCheckHoldsSql("s.shade_id")}
     ORDER BY s.shade_id
     LIMIT $2`,
    [options.afterShadeId, options.limit, [HEX_DETECTION_METHOD_VISION_DIRECT, HEX_DETECTION_METHOD_VISION_SNAP]]
  );

  const result: HexRemeasureBatchResult = {
    dryRun: options.dryRun,
    scanned: rows.length,
    measured: 0,
    updated: 0,
    unchanged: 0,
    unreadableImages: 0,
    changes: [],
    failures: [],
    nextAfterShadeId: rows.length === options.limit ? Number(rows[rows.length - 1].shadeId) : null,
  };

  const queue = rows.filter(
    (row) =>
      !isMeasuredFromBackdrop(row.promptVersion) &&
      (row.method === HEX_DETECTION_METHOD_VISION_DIRECT || isGreyHex(String(row.hex)))
  );
  const remeasure = async (row: Row) => {
    const shadeId = Number(row.shadeId);
    const hex = String(row.hex);
    const method = String(row.method) as typeof HEX_DETECTION_METHOD_VISION_DIRECT;
    let chips: SnapCandidate[];
    try {
      chips = await deps.measure(String(row.storageUrl));
    } catch (error) {
      result.unreadableImages += 1;
      result.failures.push({ shadeId, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    result.measured += 1;
    const { detection, snap, skipped } = snapDetectionToCandidates({ hex, method }, chips);
    if (skipped || !detection.hex || detection.hex.toUpperCase() === hex.toUpperCase()) {
      result.unchanged += 1;
      return;
    }
    if (!options.dryRun) {
      // Only if nobody changed or checked it since the SELECT. detected_hex_at stays: the photo was read then.
      let written: { rows: Row[] };
      try {
        written = await deps.transaction(async (client) => {
          // The lock first, in a statement of its own: a check locks the shade but changes only
          // `shade_extra_color`, so an UPDATE that waited for it would not look at the check again (#1149).
          await client.query(`SELECT 1 FROM shade WHERE shade_id = $1 FOR UPDATE`, [shadeId]);
          return client.query(
            `UPDATE shade
             SET detected_hex = $2, detected_hex_method = $3, updated_at = now()
             WHERE shade_id = $1 AND detected_hex = $4 AND detected_hex_method = $5
               AND NOT ${thermalCheckHoldsSql("$1")}
             RETURNING shade_id`,
            [shadeId, detection.hex, HEX_DETECTION_METHOD_VISION_SNAP, hex, method]
          );
        });
      } catch (error) {
        // One failed write must not reject the batch: the rows already written are listed nowhere
        // but in this result, and a later run skips them, so their old hexes would be lost.
        result.unchanged += 1;
        result.failures.push({
          shadeId,
          error: `write failed: ${error instanceof Error ? error.message : String(error)}`,
        });
        return;
      }
      if (written.rows.length === 0) {
        result.unchanged += 1;
        return;
      }
    }
    result.updated += 1;
    result.changes.push({
      shadeId,
      brand: String(row.brand),
      name: String(row.name),
      from: hex,
      to: detection.hex,
      rule: snap?.matchedBy ?? "distance",
    });
  };

  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency ?? 6) }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) await remeasure(row);
    })
  );
  result.changes.sort((a, b) => a.shadeId - b.shadeId);
  return result;
}
