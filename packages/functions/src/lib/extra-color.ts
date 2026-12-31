import type { PoolClient } from "pg";
import { EXTRA_COLOR_MIN_DISTANCE, type ExtraColor, type ShadeExtraColor } from "swatchwatch-shared";
import { oklabDistanceSql } from "./near-hex";

/**
 * The extra color of a shade (`shade_extra_color`, migration 20261231084010000_shade-extra-color, #1070):
 * the other state of a thermal polish. Written by an admin's Promote (`lib/vendor-hex.ts`) and carried
 * along by a merge, nowhere else: no ingestion, no user request (#224).
 */
type Client = Pick<PoolClient, "query">;

/** The extra colors of shade `s` as `ExtraColor[]`, NULL when it has none. For polish answers. */
export const EXTRA_COLORS_JSON_SQL = `(
      SELECT jsonb_agg(jsonb_build_object('hex', x.hex, 'role', x.role) ORDER BY x.position)
      FROM shade_extra_color x
      WHERE x.shade_id = s.shade_id
    )`;

/** The display hex of a shade as `#RRGGBB` (`normalizeHexColor` of `resolveDisplayHex`). */
const displayHexSql = (shade: string) =>
  `'#' || upper(ltrim(btrim(COALESCE(NULLIF(${shade}.vendor_hex, ''), NULLIF(${shade}.detected_hex, ''), NULLIF(${shade}.name_hex, ''))), '#'))`;

/** A check counts while both colors are those that were looked at. A write of the extra one clears it. */
const CHECK_HOLDS_SQL = `(x.checked_at IS NOT NULL AND x.checked_first_hex = ${displayHexSql("own")})`;

/** True when an admin checked both colors of the shade in `shadeId` and they are still those two. */
export const thermalCheckHoldsSql = (shadeId: string) => `EXISTS (
      SELECT 1
      FROM shade_extra_color x
      JOIN shade own ON own.shade_id = x.shade_id
      WHERE x.shade_id = ${shadeId}
        AND x.position = 1
        AND ${CHECK_HOLDS_SQL}
    )`;

/** The extra color of the shade in `shadeId` as `ShadeExtraColor`, NULL when it has none. Admin answers only. */
export const shadeExtraColorSql = (shadeId: string) => `(
      SELECT jsonb_build_object(
               'hex', x.hex,
               'role', x.role,
               'setAt', x.set_at,
               'checkedAt', CASE WHEN ${CHECK_HOLDS_SQL} THEN x.checked_at END,
               'checkedBy', CASE WHEN ${CHECK_HOLDS_SQL}
                                 THEN COALESCE(checker.email, checker.handle, '#' || checker.user_id::text) END)
      FROM shade_extra_color x
      JOIN shade own ON own.shade_id = x.shade_id
      LEFT JOIN app_user checker ON checker.user_id = x.checked_by_user_id
      WHERE x.shade_id = ${shadeId}
        AND x.position = 1
    )`;

/** A shade's extra color and the label it came from (null: none, or the label is gone). */
export interface StoredExtraColor {
  color: ShadeExtraColor | null;
  labelId: string | null;
}

export async function readExtraColor(client: Client, shadeId: number | string): Promise<StoredExtraColor> {
  const { rows } = await client.query<StoredExtraColor>(
    `SELECT ${shadeExtraColorSql("$1")} AS color,
            (SELECT x.label_id::text FROM shade_extra_color x WHERE x.shade_id = $1 AND x.position = 1) AS "labelId"`,
    [shadeId]
  );
  return rows[0] ?? { color: null, labelId: null };
}

export function sameExtraColor(a: ExtraColor | null, b: ExtraColor | null): boolean {
  return a?.hex === b?.hex && a?.role === b?.role;
}

/** Sets or, with null, removes the extra color. The caller holds the shade's row lock. Any write clears "checked". */
export async function writeExtraColor(
  client: Client,
  shadeId: number | string,
  color: ExtraColor | null,
  by: { labelId: string | null; adminUserId: number }
): Promise<void> {
  if (!color) {
    await client.query(`DELETE FROM shade_extra_color WHERE shade_id = $1`, [shadeId]);
    return;
  }
  await client.query(
    `INSERT INTO shade_extra_color (shade_id, position, hex, role, label_id, set_by_user_id)
     VALUES ($1, 1, $2, $3, $4, $5)
     ON CONFLICT (shade_id, position) DO UPDATE SET
       hex = EXCLUDED.hex,
       role = EXCLUDED.role,
       label_id = EXCLUDED.label_id,
       set_by_user_id = EXCLUDED.set_by_user_id,
       set_at = now(),
       checked_at = NULL,
       checked_by_user_id = NULL,
       checked_first_hex = NULL`,
    [shadeId, color.hex, color.role, by.labelId, by.adminUserId]
  );
}

/**
 * A merge keeps the survivor's extra color, or takes the copy's when it has none. Not when the survivor's
 * own measured color is that state already (nearer to the copy's extra color than to its first, or too
 * close to it to be a second color): "warm" would then name the wrong one of the two. Such a shade is back
 * in the list to label. It arrives unchecked, because it now stands beside another first color.
 */
export async function carryExtraColor(client: Client, sourceShadeId: number, targetShadeId: number): Promise<boolean> {
  const toSurvivor = (shade: string) =>
    oklabDistanceSql(shade, { L: "kept.oklab_l", a: "kept.oklab_a", b: "kept.oklab_b" });
  const { rowCount } = await client.query(
    `INSERT INTO shade_extra_color (shade_id, position, hex, role, label_id, set_by_user_id, set_at)
     SELECT $2, x.position, x.hex, x.role, x.label_id, x.set_by_user_id, x.set_at
     FROM shade_extra_color x
     JOIN shade copy ON copy.shade_id = x.shade_id
     JOIN shade kept ON kept.shade_id = $2
     WHERE x.shade_id = $1
       AND NOT EXISTS (SELECT 1 FROM shade_extra_color own WHERE own.shade_id = $2)
       AND (
         (NULLIF(kept.vendor_hex, '') IS NULL AND NULLIF(kept.detected_hex, '') IS NULL)
         OR ${toSurvivor("x")} > GREATEST(${EXTRA_COLOR_MIN_DISTANCE}, ${toSurvivor("copy")})
       )`,
    [sourceShadeId, targetShadeId]
  );
  return (rowCount ?? 0) > 0;
}
