/**
 * Mani log API (issue #269): `/api/manicures` CRUD for the caller's manicure history.
 *
 * Every statement is scoped to the authenticated user (`withAuth`); polishes can only be
 * referenced from the caller's own inventory and the optional photo must be an `image_asset`
 * the caller owns. Each write runs in one transaction that also recomputes the wear stats of the
 * affected inventory rows and resyncs their `inventory_event(used)` rows (see `lib/manicure.ts`).
 */
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type {
  Manicure,
  ManicureDeleteResponse,
  ManicureListResponse,
  ManicureMutationResponse,
  ManicurePolish,
  ManicurePolishRole,
  ManicureWearStat,
} from "swatchwatch-shared";
import { hasPolishOfLook, type ExtraColor } from "swatchwatch-shared";
import type { PoolClient } from "pg";
import { query, transaction } from "../lib/db";
import { withAuth } from "../lib/auth";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { EXTRA_COLORS_JSON_SQL } from "../lib/extra-color";
import { toImageProxyUrl } from "../lib/image-proxy";
import { isCatalogStorageUrl, isUserMediaStorageUrl } from "../lib/blob-storage";
import { CAPTURE_FRAME_INLINE_PREFIX, isCaptureFrameStorageUrl } from "../lib/capture-frame-store";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { releaseManicurePhoto } from "../lib/manicure-photo";
import { deleteNailPhotoBlobs } from "../lib/nail-photos";
import { trackEvent } from "../lib/telemetry";
import { RequestBodyError, readJsonObject } from "../lib/request-body";
import {
  ManicureRequestError,
  findManicureByRequestId,
  lockInventoryRows,
  parseManicureBody,
  parseManicureListQuery,
  parsePositiveId,
  readManicureWearStats,
  recomputeWearStats,
  replaceManicurePolishes,
  resolveManicurePolishes,
  syncManicureEvents,
  type ResolvedManicurePolish,
} from "../lib/manicure";

interface ManicureRow {
  id: string;
  wornOn: string;
  notes: string | null;
  photoImageId: string | null;
  photoStorageUrl: string | null;
  lookKey: string | null;
  lookName: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  totalCount?: string | number;
}

interface ManicurePolishRow {
  manicureId: string;
  shadeId: string;
  inventoryItemId: string | null;
  role: ManicurePolishRole;
  position: number;
  brand: string;
  name: string;
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  extraColors: ExtraColor[] | null;
}

/**
 * True when `ia`'s owner no longer has an account. An admin merge moves the rows that point at a
 * photo, not the photo: its row keeps the merged account's id, because the file lives in that
 * account's folder (#709). Only safe together with a link from the caller's own mani or nail photo.
 */
const PHOTO_OWNER_GONE_SQL = `NOT EXISTS (SELECT 1 FROM app_user gone WHERE gone.user_id = ia.owner_id)`;

/** `$1` = caller id. The photo is joined only when it is the caller's, or came with an account merged into theirs. */
const MANICURE_SELECT = `
  SELECT m.manicure_id::text                AS id,
         to_char(m.worn_on, 'YYYY-MM-DD')   AS "wornOn",
         m.notes,
         m.photo_image_id::text             AS "photoImageId",
         ia.storage_url                     AS "photoStorageUrl",
         m.look_key                         AS "lookKey",
         m.look_name                        AS "lookName",
         m.created_at                       AS "createdAt",
         m.updated_at                       AS "updatedAt"`;

const MANICURE_FROM = `
  FROM manicure m
  LEFT JOIN image_asset ia
    ON ia.image_id = m.photo_image_id
   AND ia.owner_type = 'user'
   AND (ia.owner_id = m.user_id OR ${PHOTO_OWNER_GONE_SQL})`;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Owner-scoped (`v3`) proxy URL for the caller's own photo. Only blobs in the user-media (or
 * catalog) container can be served, so anything else — or a signing failure — yields null
 * rather than a dead or leaked URL.
 */
function photoUrlFor(storageUrl: string | null, requestUrl: string, userId: number): string | null {
  if (!storageUrl) return null;
  try {
    if (!isUserMediaStorageUrl(storageUrl) && !isCatalogStorageUrl(storageUrl)) return null;
    return toImageProxyUrl(requestUrl, storageUrl, { ownerUserId: userId });
  } catch {
    return null;
  }
}

async function loadPolishes(userId: number, manicureIds: string[]): Promise<Map<string, ManicurePolish[]>> {
  const byManicure = new Map<string, ManicurePolish[]>();
  if (manicureIds.length === 0) return byManicure;
  const result = await query<ManicurePolishRow>(
    `SELECT mp.manicure_id::text        AS "manicureId",
            mp.shade_id::text           AS "shadeId",
            ui.inventory_item_id::text  AS "inventoryItemId",
            mp.role,
            mp.position,
            b.name_canonical            AS brand,
            s.shade_name_canonical      AS name,
            s.vendor_hex                AS "vendorHex",
            s.detected_hex              AS "detectedHex",
            s.name_hex                  AS "nameHex",
            ${EXTRA_COLORS_JSON_SQL}    AS "extraColors"
     FROM manicure_polish mp
     JOIN manicure m ON m.manicure_id = mp.manicure_id AND m.user_id = $1
     JOIN shade s ON s.shade_id = mp.shade_id
     JOIN brand b ON b.brand_id = s.brand_id
     LEFT JOIN user_inventory_item ui ON ui.user_id = $1 AND ui.shade_id = mp.shade_id
     WHERE mp.manicure_id = ANY($2::bigint[])
     ORDER BY mp.manicure_id, mp.position, mp.manicure_polish_id`,
    [userId, manicureIds]
  );
  for (const row of result.rows) {
    const list = byManicure.get(row.manicureId) ?? [];
    list.push({
      shadeId: row.shadeId,
      inventoryItemId: row.inventoryItemId,
      role: row.role,
      position: Number(row.position),
      brand: row.brand,
      name: row.name,
      vendorHex: row.vendorHex,
      detectedHex: row.detectedHex,
      nameHex: row.nameHex,
      extraColors: row.extraColors ?? null,
    });
    byManicure.set(row.manicureId, list);
  }
  return byManicure;
}

async function toManicures(rows: ManicureRow[], userId: number, requestUrl: string): Promise<Manicure[]> {
  const polishes = await loadPolishes(
    userId,
    rows.map((row) => row.id)
  );
  return rows.map((row) => ({
    id: row.id,
    wornOn: row.wornOn,
    notes: row.notes,
    photoImageId: row.photoImageId,
    photoUrl: photoUrlFor(row.photoStorageUrl, requestUrl, userId),
    polishes: polishes.get(row.id) ?? [],
    look: row.lookKey && row.lookName ? { key: row.lookKey, name: row.lookName } : null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }));
}

async function getManicureForUser(manicureId: number, userId: number, requestUrl: string): Promise<Manicure | null> {
  const result = await query<ManicureRow>(
    `${MANICURE_SELECT}
     ${MANICURE_FROM}
     WHERE m.manicure_id = $2 AND m.user_id = $1`,
    [userId, manicureId]
  );
  if (result.rows.length === 0) return null;
  const [manicure] = await toManicures(result.rows, userId, requestUrl);
  return manicure;
}

/**
 * 404 unless `imageId` is an image_asset the caller owns (`owner_type = 'user'`), or one left by an
 * account merged into theirs that their own nail photo or mani points at; 400 when it is a Rapid
 * Add capture frame (its blob is released when the scan ends, so it is never a photo).
 */
async function assertOwnedPhoto(client: PoolClient, userId: number, imageId: number): Promise<void> {
  const owned = await client.query<{ storageUrl: string | null; ownerId: string }>(
    `SELECT ia.storage_url AS "storageUrl", ia.owner_id::text AS "ownerId"
     FROM image_asset ia
     WHERE ia.image_id = $1
       AND ia.owner_type = 'user'
       AND (
         ia.owner_id = $2
         OR (
           ${PHOTO_OWNER_GONE_SQL}
           AND (
             EXISTS (
               SELECT 1 FROM inventory_nail_photo np
               JOIN user_inventory_item ui ON ui.inventory_item_id = np.inventory_item_id
               WHERE np.image_id = ia.image_id AND ui.user_id = $2
             )
             OR EXISTS (SELECT 1 FROM manicure m WHERE m.photo_image_id = ia.image_id AND m.user_id = $2)
           )
         )
       )`,
    [imageId, userId]
  );
  if (owned.rows.length === 0) {
    throw new ManicureRequestError(404, "Photo not found");
  }
  const { storageUrl, ownerId } = owned.rows[0];
  if (
    isCaptureFrameStorageUrl(storageUrl, ownerId) ||
    (typeof storageUrl === "string" && storageUrl.startsWith(CAPTURE_FRAME_INLINE_PREFIX))
  ) {
    throw new ManicureRequestError(400, "capture frames cannot be used as photos");
  }
}

/** Current `photo_image_id` of a manicure already locked by `lockOwnManicure`. */
async function currentPhotoImageId(client: PoolClient, userId: number, manicureId: number): Promise<string | null> {
  const result = await client.query<{ photoImageId: string | null }>(
    `SELECT photo_image_id::text AS "photoImageId" FROM manicure WHERE manicure_id = $1 AND user_id = $2`,
    [manicureId, userId]
  );
  return result.rows[0]?.photoImageId ?? null;
}

/** `look_key` of a manicure already locked by `lockOwnManicure`. */
async function currentLookKey(client: PoolClient, userId: number, manicureId: number): Promise<string | null> {
  const result = await client.query<{ lookKey: string | null }>(
    `SELECT look_key AS "lookKey" FROM manicure WHERE manicure_id = $1 AND user_id = $2`,
    [manicureId, userId]
  );
  return result.rows[0]?.lookKey ?? null;
}

/** Lock the caller's manicure and return its current shade ids; 404 when it is not theirs. */
async function lockOwnManicure(client: PoolClient, userId: number, manicureId: number): Promise<number[]> {
  const found = await client.query(
    `SELECT manicure_id FROM manicure WHERE manicure_id = $1 AND user_id = $2 FOR UPDATE`,
    [manicureId, userId]
  );
  if (found.rows.length === 0) {
    throw new ManicureRequestError(404, "Manicure not found");
  }
  const shades = await client.query<{ shadeId: string }>(
    `SELECT DISTINCT shade_id::text AS "shadeId" FROM manicure_polish WHERE manicure_id = $1`,
    [manicureId]
  );
  return shades.rows.map((row) => Number(row.shadeId));
}

function requestErrorResponse(error: ManicureRequestError | RequestBodyError): HttpResponseInit {
  return { status: error.status, jsonBody: { error: error.message } };
}

function parseIdParam(request: HttpRequest): number {
  const id = request.params.id;
  if (!id) throw new ManicureRequestError(400, "Manicure id is required");
  return parsePositiveId(id, "Manicure id");
}

async function getManicures(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  try {
    if (request.params.id) {
      const manicureId = parseIdParam(request);
      const manicure = await getManicureForUser(manicureId, userId, request.url);
      if (!manicure) return { status: 404, jsonBody: { error: "Manicure not found" } };
      return { status: 200, jsonBody: manicure };
    }

    const filters = parseManicureListQuery(new URL(request.url).searchParams);
    const params = [
      userId,
      filters.from,
      filters.to,
      filters.shadeId,
      filters.pageSize,
      (filters.page - 1) * filters.pageSize,
    ];
    const where = `
      WHERE m.user_id = $1
        AND ($2::date IS NULL OR m.worn_on >= $2::date)
        AND ($3::date IS NULL OR m.worn_on <= $3::date)
        AND ($4::bigint IS NULL OR EXISTS (
              SELECT 1 FROM manicure_polish mpf
              WHERE mpf.manicure_id = m.manicure_id AND mpf.shade_id = $4::bigint))`;
    const result = await query<ManicureRow>(
      `${MANICURE_SELECT},
              COUNT(*) OVER() AS "totalCount"
       ${MANICURE_FROM}
       ${where}
       ORDER BY m.worn_on DESC, m.manicure_id DESC
       LIMIT $5 OFFSET $6`,
      params
    );

    let total: number;
    if (result.rows.length > 0) {
      total = Number(result.rows[0].totalCount ?? result.rows.length);
    } else if (filters.page === 1) {
      total = 0;
    } else {
      // Page past the end: the window count is unavailable, count explicitly.
      const count = await query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM manicure m ${where}`,
        params.slice(0, 4)
      );
      total = Number(count.rows[0]?.total ?? 0);
    }

    const body: ManicureListResponse = {
      manicures: await toManicures(result.rows, userId, request.url),
      total,
      page: filters.page,
      pageSize: filters.pageSize,
    };
    return { status: 200, jsonBody: body };
  } catch (error) {
    if (error instanceof ManicureRequestError || error instanceof RequestBodyError) return requestErrorResponse(error);
    return internalServerError(context, error, "Failed to fetch manicures", "manicures.get");
  }
}

async function finishWrite(
  userId: number,
  wearStats: ManicureWearStat[],
  affectedShadeIds: number[]
): Promise<void> {
  await invalidatePolishCachesForUser(
    userId,
    Array.from(new Set([...affectedShadeIds, ...wearStats.map((stat) => Number(stat.shadeId))]))
  );
}

/**
 * Log a manicure. A `clientRequestId` the caller has used before (a double tap, a retry after a lost
 * answer) writes nothing and answers 200 with the mani the first request logged (#990); two at once
 * are settled by the unique index, so exactly one inserts.
 */
async function createManicure(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  try {
    const body = parseManicureBody(await readJsonObject(request), "create");
    const polishRefs = body.polishes!;

    const { clientRequestId } = body;

    const { manicureId, wearStats, shadeIds, alreadyLogged } = await transaction(async (client) => {
      const repeated = async (manicureId: number) => {
        const wearStats = await readManicureWearStats(client, userId, manicureId);
        return { manicureId, wearStats, shadeIds: [] as number[], alreadyLogged: true };
      };
      // First, so a retry is answered even if a polish was archived in the meantime.
      const loggedBefore = clientRequestId ? await findManicureByRequestId(client, userId, clientRequestId) : null;
      if (loggedBefore !== null) return repeated(loggedBefore);

      let resolved: ResolvedManicurePolish[];
      try {
        if (body.photoImageId) await assertOwnedPhoto(client, userId, body.photoImageId);
        resolved = await resolveManicurePolishes(client, userId, polishRefs);
      } catch (error) {
        // The first request may have committed after the look above, and a polish been archived since:
        // this is still a repeat of it, not a request to refuse.
        const isRefusal = error instanceof ManicureRequestError && clientRequestId;
        const winner = isRefusal ? await findManicureByRequestId(client, userId, clientRequestId) : null;
        if (winner === null) throw error;
        return repeated(winner);
      }
      const shadeIds = Array.from(new Set(resolved.map((p) => p.shadeId)));
      await lockInventoryRows(client, userId, shadeIds);
      const look = body.look && hasPolishOfLook(body.look.key, shadeIds) ? body.look : null;

      const inserted = await client.query<{ manicureId: string }>(
        `INSERT INTO manicure (user_id, worn_on, notes, photo_image_id, client_request_id, look_key, look_name)
         VALUES ($1, $2::date, $3, $4, $5::uuid, $6, $7)
         ON CONFLICT (user_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING manicure_id::text AS "manicureId"`,
        [
          userId,
          body.wornOn,
          body.notes ?? null,
          body.photoImageId ?? null,
          clientRequestId,
          look?.key ?? null,
          look?.name ?? null,
        ]
      );
      if (inserted.rows.length === 0) {
        // The same request, a moment earlier, won the race and has committed.
        const winner = clientRequestId ? await findManicureByRequestId(client, userId, clientRequestId) : null;
        if (winner === null) throw new ManicureRequestError(409, "The mani wasn't logged. Please try again.");
        return repeated(winner);
      }
      const manicureId = Number(inserted.rows[0].manicureId);
      await replaceManicurePolishes(client, manicureId, resolved, { deleteExisting: false });
      await syncManicureEvents(client, userId, manicureId);
      const wearStats = await recomputeWearStats(client, userId, shadeIds);
      return { manicureId, wearStats, shadeIds, alreadyLogged: false };
    });

    // Also after a repeat: the first request may have been cut off between its commit and this.
    await finishWrite(userId, wearStats, shadeIds);
    if (alreadyLogged) {
      trackEvent("manicure.repeat_ignored", { userId });
    } else {
      trackEvent("manicure.logged", {
        userId,
        polishCount: polishRefs.length,
        hasPhoto: Boolean(body.photoImageId),
        hasNotes: Boolean(body.notes),
      });
    }

    const manicure = await getManicureForUser(manicureId, userId, request.url);
    if (!manicure) return { status: 500, jsonBody: { error: "Created manicure not found" } };
    const responseBody: ManicureMutationResponse = { ...manicure, wearStats, ...(alreadyLogged ? { alreadyLogged } : {}) };
    return { status: alreadyLogged ? 200 : 201, jsonBody: responseBody };
  } catch (error) {
    if (error instanceof ManicureRequestError || error instanceof RequestBodyError) return requestErrorResponse(error);
    return internalServerError(context, error, "Failed to log manicure", "manicures.create");
  }
}

async function updateManicure(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  try {
    const manicureId = parseIdParam(request);
    const body = parseManicureBody(await readJsonObject(request), "update");

    const { wearStats, affected, releasedPhotoUrl } = await transaction(async (client) => {
      const previousShadeIds = await lockOwnManicure(client, userId, manicureId);
      if (body.photoImageId) await assertOwnedPhoto(client, userId, body.photoImageId);
      const previousPhotoImageId =
        body.photoImageId !== undefined ? await currentPhotoImageId(client, userId, manicureId) : null;

      const resolved = body.polishes
        ? await resolveManicurePolishes(client, userId, body.polishes, new Set(previousShadeIds))
        : undefined;
      const affected = Array.from(
        new Set([...previousShadeIds, ...(resolved ?? []).map((p) => p.shadeId)])
      );
      await lockInventoryRows(client, userId, affected);

      const lookKey = resolved ? await currentLookKey(client, userId, manicureId) : null;
      const lookGone = Boolean(resolved && lookKey && !hasPolishOfLook(lookKey, resolved.map((p) => p.shadeId)));

      const provided: string[] = [];
      if (body.notes !== undefined) provided.push("notes");
      if (body.photoImageId !== undefined) provided.push("photoImageId");
      await client.query(
        `UPDATE manicure
         SET worn_on        = COALESCE($3::date, worn_on),
             notes          = CASE WHEN 'notes' = ANY($6::text[]) THEN $4 ELSE notes END,
             photo_image_id = CASE WHEN 'photoImageId' = ANY($6::text[]) THEN $5::bigint ELSE photo_image_id END,
             look_key       = CASE WHEN $7::boolean THEN NULL ELSE look_key END,
             look_name      = CASE WHEN $7::boolean THEN NULL ELSE look_name END,
             updated_at     = now()
         WHERE manicure_id = $1 AND user_id = $2`,
        [
          manicureId,
          userId,
          body.wornOn ?? null,
          body.notes ?? null,
          body.photoImageId ?? null,
          provided,
          lookGone,
        ]
      );
      if (resolved) {
        await replaceManicurePolishes(client, manicureId, resolved, { deleteExisting: true });
      }
      await syncManicureEvents(client, userId, manicureId);
      const wearStats = await recomputeWearStats(client, userId, affected);
      const releasedPhotoUrl =
        previousPhotoImageId && previousPhotoImageId !== String(body.photoImageId ?? "")
          ? await releaseManicurePhoto(client, userId, previousPhotoImageId)
          : null;
      return { wearStats, affected, releasedPhotoUrl };
    });

    if (releasedPhotoUrl) await deleteNailPhotoBlobs([releasedPhotoUrl], context);
    await finishWrite(userId, wearStats, affected);
    trackEvent("manicure.updated", { userId, polishesReplaced: Boolean(body.polishes) });

    const manicure = await getManicureForUser(manicureId, userId, request.url);
    if (!manicure) return { status: 404, jsonBody: { error: "Manicure not found" } };
    const responseBody: ManicureMutationResponse = { ...manicure, wearStats };
    return { status: 200, jsonBody: responseBody };
  } catch (error) {
    if (error instanceof ManicureRequestError || error instanceof RequestBodyError) return requestErrorResponse(error);
    return internalServerError(context, error, "Failed to update manicure", "manicures.update");
  }
}

async function deleteManicure(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  try {
    const manicureId = parseIdParam(request);

    const { wearStats, affected, releasedPhotoUrl } = await transaction(async (client) => {
      const affected = await lockOwnManicure(client, userId, manicureId);
      const photoImageId = await currentPhotoImageId(client, userId, manicureId);
      await lockInventoryRows(client, userId, affected);
      // Cascades to manicure_polish and to the manicure's inventory_event rows.
      await client.query(`DELETE FROM manicure WHERE manicure_id = $1 AND user_id = $2`, [manicureId, userId]);
      const wearStats = await recomputeWearStats(client, userId, affected);
      // A photo uploaded for this mani (#327) goes with it; shared photos are kept.
      const releasedPhotoUrl = await releaseManicurePhoto(client, userId, photoImageId);
      return { wearStats, affected, releasedPhotoUrl };
    });

    if (releasedPhotoUrl) await deleteNailPhotoBlobs([releasedPhotoUrl], context);
    await finishWrite(userId, wearStats, affected);
    trackEvent("manicure.deleted", { userId });

    const responseBody: ManicureDeleteResponse = {
      message: "Manicure deleted",
      id: String(manicureId),
      wearStats,
    };
    return { status: 200, jsonBody: responseBody };
  } catch (error) {
    if (error instanceof ManicureRequestError || error instanceof RequestBodyError) return requestErrorResponse(error);
    return internalServerError(context, error, "Failed to delete manicure", "manicures.delete");
  }
}

app.http("manicures-list", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "manicures/{id?}",
  handler: withCors(withAuth(getManicures)),
});

app.http("manicures-create", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "manicures",
  handler: withCors(withAuth(createManicure)),
});

app.http("manicures-mutate", {
  methods: ["PUT", "PATCH", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "manicures/{id}",
  handler: withCors(
    withAuth(async (request, context, userId) => {
      if (request.method?.toUpperCase() === "DELETE") {
        return deleteManicure(request, context, userId);
      }
      return updateManicure(request, context, userId);
    })
  ),
});
