/**
 * Looks follow a shade that another one replaces, like the rest of what a user has on it. A look's key
 * is made of its shade ids (`savedLookKey`) and is kept twice: on the saved look (`user_look.look_key`)
 * and on each mani logged from the look (`manicure.look_key`, saved look or not), which is how a saved
 * look knows its wears. The two change together, or the wears are lost; and a mani whose key names a
 * shade it no longer has loses its look with the next edit (`hasPolishOfLook`).
 *
 * Every path that moves `manicure_polish` rows to another shade calls this in the same transaction:
 * a user's accepted catalog match (`moveToCatalogShade`) and every merge (`mergeShadeInto`: the review
 * queue, the batch jobs, brand-store corrections).
 */
import type { PoolClient } from "pg";
import { savedLookKey, type SavedLookStep } from "swatchwatch-shared";

type Queryable = Pick<PoolClient, "query">;

/** The shade a look names from now on. */
export interface LookShade {
  shadeId: number | string;
  brand: string;
  name: string;
}

/** SQL: the shade ids of a look key, as text[]. */
const keyShades = (key: string) => `string_to_array(split_part(${key}, ':', 2), ',')`;

/**
 * One user's looks with `shadeId` name `target` instead. The saved look's row stays, and with it a share
 * link. When the user already has a saved look of the new combination the two are one look: the one
 * without a live share link goes, and if both have one the old look is left as it was (its manis count
 * for the other, which is the same combination).
 */
export async function moveLooksToShade(client: Queryable, userId: number, shadeId: number, target: LookShade): Promise<void> {
  const from = String(shadeId);
  const to = String(target.shadeId);
  await client.query(
    `UPDATE manicure m
     SET look_key = split_part(m.look_key, ':', 1) || ':' || array_to_string(array_replace(${keyShades("m.look_key")}, $2::text, $3::text), ',')
     WHERE m.user_id = $1
       AND m.look_key IS NOT NULL
       AND $2::text = ANY(${keyShades("m.look_key")})`,
    [userId, from, to]
  );

  const looks = await client.query<{ id: string; key: string; templateId: string; steps: SavedLookStep[]; shared: boolean }>(
    `SELECT ul.user_look_id::text AS id,
            ul.look_key AS key,
            ul.template_id AS "templateId",
            ul.steps,
            EXISTS (
              SELECT 1 FROM look_share ls
              WHERE ls.user_look_id = ul.user_look_id AND ls.user_id = $1 AND ls.revoked_at IS NULL
            ) AS shared
     FROM user_look ul
     WHERE ul.user_id = $1
     ORDER BY ul.user_look_id`,
    [userId]
  );
  const byKey = new Map(looks.rows.map((look) => [look.key, look]));
  for (const look of looks.rows) {
    if (!look.steps.some((step) => step.shadeId === from)) continue;
    const steps = look.steps.map((step) => (step.shadeId === from ? { ...step, shadeId: to, brand: target.brand, name: target.name } : step));
    const key = savedLookKey(look.templateId, steps);
    const same = byKey.get(key);
    if (same?.shared && look.shared) continue;
    if (same) {
      await client.query(`DELETE FROM user_look WHERE user_id = $1 AND user_look_id = $2`, [userId, same.shared ? look.id : same.id]);
      if (same.shared) continue;
    }
    await client.query(`UPDATE user_look SET look_key = $3, steps = $4::jsonb WHERE user_id = $1 AND user_look_id = $2`, [
      userId,
      look.id,
      key,
      JSON.stringify(steps),
    ]);
    byKey.delete(look.key);
    byKey.set(key, look);
  }
}

/** The same for everyone who has a look with the shade, one user at a time (a merge). */
export async function moveEveryonesLooksToShade(client: Queryable, shadeId: number, targetShadeId: number): Promise<void> {
  const users = await client.query<{ userId: string }>(
    `SELECT ul.user_id::text AS "userId" FROM user_look ul WHERE $1::text = ANY(${keyShades("ul.look_key")})
     UNION
     SELECT m.user_id::text FROM manicure m WHERE m.look_key IS NOT NULL AND $1::text = ANY(${keyShades("m.look_key")})`,
    [String(shadeId)]
  );
  if (users.rows.length === 0) return;
  const target = await client.query<LookShade>(
    `SELECT s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE s.shade_id = $1`,
    [targetShadeId]
  );
  for (const userId of users.rows.map((row) => Number(row.userId)).sort((a, b) => a - b)) {
    await moveLooksToShade(client, userId, shadeId, target.rows[0]);
  }
}
