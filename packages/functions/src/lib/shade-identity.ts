/**
 * Which existing shade a brand, a name and a finish are for the caller: what adding a private shade ends
 * on instead of making one. The write (`findOrCreateShade`) and what is said before it (the import's
 * review) ask with the same SQL, so that the review cannot name another polish than the import changes.
 *
 * Match on brand + name + finish, with NULL-safe finish comparison. Another user's private
 * `user_submitted` shade is never matched: the caller must not be linked to (or learn about) it.
 * idx_shade_unique includes product_line_id (NULL here, and NULLs are distinct in a unique index), so the
 * caller can still get their own row with the same brand + name + finish. Catalog rows are preferred over
 * private ones. A submission an admin merged into a catalog shade (review queue) resolves to its merge
 * target: `merged_into_shade_id`, when it is set.
 *
 * The arguments are SQL, parameters or columns, never values.
 */
export function existingShadeSql(sql: { brandId: string; name: string; finish: string; userId: string }): string {
  const { brandId, name, finish, userId } = sql;
  return `SELECT s.shade_id,
            (s.status = 'user_submitted' AND s.created_by_user_id = ${userId} AND s.merged_into_shade_id IS NULL) AS own_submitted,
            s.merged_into_shade_id
     FROM shade s
     WHERE s.brand_id = ${brandId}
       AND s.shade_name_canonical = ${name}
       AND s.product_line_id IS NULL
       AND COALESCE(s.finish, '') = COALESCE(${finish}, '')
       AND (
         s.status <> 'user_submitted'
         OR s.created_by_user_id = ${userId}
         OR EXISTS (SELECT 1 FROM user_inventory_item own WHERE own.shade_id = s.shade_id AND own.user_id = ${userId})
       )
     ORDER BY (s.status = 'user_submitted') ASC, (s.merged_into_shade_id IS NOT NULL) ASC, s.shade_id ASC
     LIMIT 1`;
}
