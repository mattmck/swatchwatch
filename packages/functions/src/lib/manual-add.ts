/**
 * A manual add (`POST /api/polishes` with a brand and a name) finds the catalog's polish as people
 * type it: any capitals or punctuation, a known other spelling of the brand, with or without a finish.
 * Without this the add became the user's private copy, with no picture, buy link or duplicate check.
 */
import type { PolishCreateRequest, PolishStatus } from "swatchwatch-shared";
import type { PoolClient, QueryResultRow } from "pg";
import { visibleBrandSql } from "./brand-resolve";
import type { InventoryFieldsUpdate } from "./inventory";
import { POLISH_MAX_QUANTITY } from "./polish-request";

type Db = Pick<PoolClient, "query">;

/** First key of the two-int advisory lock below; the frame cap uses 568_001, job admission 532_001. */
const POLISH_CREATE_LOCK_CLASS = 552_002;

/**
 * One create or rename at a time per user, until the transaction ends: no unique index stops two shades of the
 * same name (`product_line_id` is NULL), so the same polish added from two tabs became two copies.
 * Take it before looking for the polish, or the second add looks too early, and before writing any
 * inventory row, or two transactions can wait on each other.
 */
export async function lockPolishCreates(client: Db, userId: number): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock($1::int, ($2::bigint % 2147483647)::int)`, [POLISH_CREATE_LOCK_CLASS, userId]);
}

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

/** A transaction's client, or the pool (`{ query }`) for a read on its own. */
interface HeldReader {
  query<T extends QueryResultRow>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** The picked finishes ($n) do not contradict shade `s`: they share one, or either side names none. */
const finishFitsSql = (param: string) => `(
         cardinality(${param}::text[]) = 0
         OR s.finishes && ${param}::text[]
         OR (cardinality(s.finishes) = 0 AND (COALESCE(s.finish, '') = '' OR lower(s.finish) = ANY(${param}::text[])))
       )`;

/**
 * The one polish already on the caller's list with that brand and name, a private one of their own
 * included. Asked before the catalog, so adding a polish again never puts it on the list twice.
 */
export async function findHeldShadeByName(
  client: HeldReader,
  userId: number,
  brand: string,
  shadeName: string,
  finishes: readonly string[]
): Promise<number | null> {
  const result = await client.query<{ shade_id: number | string }>(
    `SELECT s.shade_id
     FROM user_inventory_item ui
     JOIN shade s ON s.shade_id = ui.shade_id
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE ui.user_id = $1
       AND (lower(b.name_canonical) = lower($2)
         OR EXISTS (SELECT 1 FROM brand_alias ba WHERE ba.brand_id = b.brand_id AND lower(ba.alias) = lower($2)))
       AND s.name_key = shade_name_key($3::text)
       AND s.name_key <> ''
       AND s.merged_into_shade_id IS NULL
       AND ${finishFitsSql("$4")}
     LIMIT 2`,
    [userId, brand.trim(), shadeName, [...finishes]]
  );
  return result.rows.length === 1 ? Number(result.rows[0].shade_id) : null;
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
       AND ${finishFitsSql("$3")}
     LIMIT 2`,
    [brandId, shadeName, [...finishes]]
  );
  return result.rows.length === 1 ? Number(result.rows[0].shade_id) : null;
}

/**
 * `retry` says that this add was sent before and may be saved. With a scan the server knows: the caller
 * holds the scan's lock and has found nothing saved for it, so this is the first one and counts in full.
 * Without a scan nobody knows, so a polish the user has gets no other bottle.
 */
export function settleRetry(body: PolishCreateRequest, options: { knownUnsaved: boolean }): PolishCreateRequest {
  if (!body.retry) return body;
  if (options.knownUnsaved) {
    const first = { ...body };
    delete first.retry;
    return first;
  }
  return body.addBottle ? { ...body, addBottle: false, quantity: 1 } : body;
}

/** Where the polish is on the caller's list before the add, or null: the answer says from where it moved. */
export async function readHeldStatus(client: Db, userId: number, shadeId: number): Promise<PolishStatus | null> {
  const result = await client.query<{ status: PolishStatus }>(
    `SELECT status AS "status" FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`,
    [userId, shadeId]
  );
  return result.rows[0]?.status ?? null;
}

export interface NamedAdd {
  body: PolishCreateRequest;
  fields: InventoryFieldsUpdate;
  /** The caller owns the polish already: `body.quantity` is its whole count. */
  owned: boolean;
  /** Bottles this add puts on that count; 0 for a retry, or when another status was asked. */
  added: number;
}

/**
 * What an add by name saves when it turns out to be a polish the caller already owns: another bottle.
 * The bottles are added up, it stays owned (also when `wishlist` or `destash` was asked, which add
 * none), and what is already written on it (notes, rating, size, tags, price) wins over what was typed
 * this time. Every other add is returned as it came.
 *
 * `body.retry` (after `settleRetry`) repeats an add that may be saved, so nothing is added up and the
 * count only rises to the number typed.
 */
export async function asAnotherBottle(
  client: Db,
  userId: number,
  shadeId: number,
  body: PolishCreateRequest,
  fields: InventoryFieldsUpdate
): Promise<NamedAdd> {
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
  if (!held) return { body, fields, owned: false, added: 0 };

  const typed = (fields.status ?? "owned") === "owned" ? (body.quantity ?? 1) : 0;
  const quantity = Math.min(POLISH_MAX_QUANTITY, body.retry ? Math.max(held.quantity, typed) : held.quantity + typed);
  const nextBody: PolishCreateRequest = { ...body, quantity };
  const nextFields: InventoryFieldsUpdate = { ...fields };
  delete nextFields.status;
  // It stays where it is: naming a polish again does not move the ones on the shelf.
  delete nextFields.storagePlaceId;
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
  return { body: nextBody, fields: nextFields, owned: true, added: quantity - held.quantity };
}
