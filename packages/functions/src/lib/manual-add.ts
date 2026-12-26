/**
 * A manual add (`POST /api/polishes` with a brand and a name) finds the catalog's polish as people
 * type it: any capitals or punctuation, a known other spelling of the brand, with or without a finish.
 * Without this the add became the user's private copy, with no picture, buy link or duplicate check.
 */
import type { PolishCreateRequest } from "swatchwatch-shared";
import type { PoolClient } from "pg";
import { visibleBrandSql } from "./brand-resolve";
import type { InventoryFieldsUpdate } from "./inventory";
import { POLISH_MAX_QUANTITY } from "./polish-request";

type Db = Pick<PoolClient, "query">;

/** The catalog's spelling of a typed brand ("opi" → "OPI"), or the typed text when no visible brand has it. */
export async function catalogBrandName(client: Db, userId: number, typed: string): Promise<string> {
  const brand = typed.trim();
  const result = await client.query<{ name: string }>(
    `SELECT b.name_canonical AS name
     FROM brand b
     WHERE (lower(b.name_canonical) = lower($1)
        OR EXISTS (SELECT 1 FROM brand_alias ba WHERE ba.brand_id = b.brand_id AND lower(ba.alias) = lower($1)))
       AND ${visibleBrandSql("$2")}
     -- The catalog's brand first: an earlier add may have left the user a brand of their own ("opi").
     ORDER BY EXISTS (SELECT 1 FROM shade cs WHERE cs.brand_id = b.brand_id AND cs.status = 'active' AND cs.merged_into_shade_id IS NULL) DESC,
              (b.name_canonical = $1) DESC, (lower(b.name_canonical) = lower($1)) DESC, b.brand_id
     LIMIT 1`,
    [brand, userId]
  );
  return result.rows[0]?.name ?? brand;
}

/**
 * The one shared catalog shade of the brand with that name (`shade.name_key`), when its finish does
 * not contradict the picked ones: it shares one, or the catalog or the user names none. Null when
 * there is none, or several: then the user's words cannot say which bottle it is.
 */
export async function findCatalogShadeByName(
  client: Db,
  brandId: number,
  shadeName: string,
  finishes: readonly string[]
): Promise<number | null> {
  const result = await client.query<{ shade_id: number | string }>(
    `SELECT s.shade_id
     FROM shade s
     WHERE s.brand_id = $1
       AND s.name_key = shade_name_key($2::text)
       AND s.name_key <> ''
       AND s.status NOT IN ('user_submitted', 'excluded')
       AND s.merged_into_shade_id IS NULL
       AND s.product_category <> 'accessory'
       AND (
         cardinality($3::text[]) = 0
         OR s.finishes && $3::text[]
         OR (cardinality(s.finishes) = 0 AND (COALESCE(s.finish, '') = '' OR lower(s.finish) = ANY($3::text[])))
       )
     LIMIT 2`,
    [brandId, shadeName, [...finishes]]
  );
  return result.rows.length === 1 ? Number(result.rows[0].shade_id) : null;
}

/**
 * What an add by name saves when it turns out to be a polish the caller already owns: another bottle.
 * The bottles are added up, it stays owned, and what is already written on it (notes, rating, size,
 * tags, price) wins over what was typed this time. Every other add is returned as it came.
 */
export async function asAnotherBottle(
  client: Db,
  userId: number,
  shadeId: number,
  body: PolishCreateRequest,
  fields: InventoryFieldsUpdate
): Promise<{ body: PolishCreateRequest; fields: InventoryFieldsUpdate }> {
  const result = await client.query<{
    quantity: number;
    notes: string | null;
    rating: number | null;
    size: string | null;
    tags: string[] | null;
    purchaseDate: unknown;
    purchasePrice: unknown;
  }>(
    `SELECT quantity, notes, rating, size_display AS size, tags,
            purchase_date AS "purchaseDate", purchase_price AS "purchasePrice"
     FROM user_inventory_item
     WHERE user_id = $1 AND shade_id = $2 AND status = 'owned'
     FOR UPDATE`,
    [userId, shadeId]
  );
  const held = result.rows[0];
  if (!held) return { body, fields };

  const added = (fields.status ?? "owned") === "owned" ? (body.quantity ?? 1) : 0;
  const nextBody: PolishCreateRequest = { ...body, quantity: Math.min(POLISH_MAX_QUANTITY, held.quantity + added) };
  const nextFields: InventoryFieldsUpdate = { ...fields };
  delete nextFields.status;
  if (held.notes) delete nextBody.notes;
  if (held.size) delete nextBody.size;
  if (held.tags?.length) delete nextBody.tags;
  if (held.rating !== null) {
    delete nextBody.rating;
    delete nextFields.rating;
  }
  if (held.purchaseDate !== null) {
    delete nextBody.purchaseDate;
    delete nextFields.purchaseDate;
  }
  if (held.purchasePrice !== null) {
    delete nextFields.purchasePrice;
    delete nextFields.purchaseCurrency;
  }
  return { body: nextBody, fields: nextFields };
}
