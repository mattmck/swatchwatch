import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  STORAGE_ASSIGN_MAX,
  STORAGE_PLACES_MAX,
  STORAGE_UNDO_DELETE_MAX,
  parseStoragePlaceName,
  type StoragePlaceAssignResponse,
  type StoragePlaceDeleteResponse,
  type StoragePlaceSavedResponse,
} from "swatchwatch-shared";
import type { PoolClient } from "pg";
import { withAuth } from "../lib/auth";
import { query, transaction } from "../lib/db";
import { retryDeadlocks } from "../lib/deadlocks";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { parseIdText } from "../lib/polish-request";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import {
  createPlace,
  deletePlace,
  listPlaces,
  movePolishes,
  orderPlaces,
  renamePlace,
} from "../lib/storage-places";
import { storagePlaceAnswer } from "../lib/storage-places-http";
import { trackEvent } from "../lib/telemetry";

/**
 * Storage places (#1117), all for the signed-in user's own data (`lib/storage-places.ts`):
 *
 * GET    /api/storage-places          their places in order, with how many polishes live in each
 * POST   /api/storage-places          a new one (or, with `undoDelete`, a deleted one back)
 * PATCH  /api/storage-places/{id}     rename
 * DELETE /api/storage-places/{id}     delete; the polishes stay, without a place
 * PUT    /api/storage-places/order    the ids in the new order
 * PUT    /api/storage-places/assign   put polishes in a place, or take them out of theirs
 *
 * The feature `storagePlaces` decides what the apps show, not whether these answer. Events carry counts
 * and never a name.
 */
type Handler = (request: HttpRequest, userId: number) => Promise<HttpResponseInit>;

class InvalidRequest extends Error {}

function handler(operation: string, run: Handler) {
  return async (request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> => {
    context.log(`${request.method} /api/storage-places (${operation})`);
    try {
      return await run(request, userId);
    } catch (error: unknown) {
      const answer = storagePlaceAnswer(error);
      if (answer) return answer;
      if (error instanceof InvalidRequest) return { status: 400, jsonBody: { error: error.message } };
      if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
      return internalServerError(context, error, "Failed to save your places", operation);
    }
  };
}

/** Rows of up to a whole collection and one place change together, or not at all. */
const change = <T>(run: (client: PoolClient) => Promise<T>) => retryDeadlocks(() => transaction(run));

function readName(value: unknown): string {
  const parsed = parseStoragePlaceName(value);
  if (!parsed.ok) throw new InvalidRequest(parsed.error);
  return parsed.name;
}

/** An id as it comes in JSON, text or a number. */
function readId(value: unknown, field: string): number {
  const id = typeof value === "string" || typeof value === "number" ? parseIdText(String(value)) : null;
  if (id === null) throw new InvalidRequest(`${field} must be an id`);
  return id;
}

function readIds(value: unknown, field: string, max: number): number[] {
  if (!Array.isArray(value)) throw new InvalidRequest(`${field} must be a list of ids`);
  if (value.length > max) throw new InvalidRequest(`${field} can have at most ${max} entries`);
  return [...new Set(value.map((entry) => readId(entry, field)))];
}

const readPlaceId = (value: unknown, field: string) => (value === null ? null : readId(value, field));

const list = handler("storagePlaces.list", async (_request, userId) => ({
  status: 200,
  jsonBody: await listPlaces({ query }, userId),
}));

function readUndoDelete(value: unknown): { position: number; shadeIds: number[] } | undefined {
  if (value === undefined || value === null) return undefined;
  const { position, shadeIds } = value as Record<string, unknown>;
  if (typeof position !== "number" || !Number.isInteger(position) || position < 0 || position > 10_000) {
    throw new InvalidRequest("undoDelete.position must be a whole number");
  }
  return { position, shadeIds: readIds(shadeIds, "undoDelete.shadeIds", STORAGE_UNDO_DELETE_MAX) };
}

const create = handler("storagePlaces.create", async (request, userId) => {
  const body = await readJsonObject(request);
  const name = readName(body.name);
  const undoDelete = readUndoDelete(body.undoDelete);
  const saved: StoragePlaceSavedResponse = await change((client) => createPlace(client, userId, name, undoDelete));
  await invalidatePolishCachesForUser(userId, undoDelete ? "all" : []);
  trackEvent("storage.place_created", { userId, places: saved.places.length, undo: Boolean(undoDelete) });
  return { status: 201, jsonBody: saved };
});

const rename = handler("storagePlaces.rename", async (request, userId) => {
  const id = readId(request.params.id, "id");
  const name = readName((await readJsonObject(request)).name);
  const saved: StoragePlaceSavedResponse = await change((client) => renamePlace(client, userId, id, name));
  await invalidatePolishCachesForUser(userId, "all");
  return { status: 200, jsonBody: saved };
});

const remove = handler("storagePlaces.delete", async (request, userId) => {
  const id = readId(request.params.id, "id");
  const answer: StoragePlaceDeleteResponse = await change((client) => deletePlace(client, userId, id));
  await invalidatePolishCachesForUser(userId, "all");
  trackEvent("storage.place_deleted", { userId, places: answer.places.length, polishes: answer.deleted.count });
  return { status: 200, jsonBody: answer };
});

const order = handler("storagePlaces.order", async (request, userId) => {
  // A merged account can have more than the cap, and all of them have an order.
  const ids = readIds((await readJsonObject(request)).ids, "ids", STORAGE_PLACES_MAX * 10);
  const answer = await change((client) => orderPlaces(client, userId, ids.map(String)));
  await invalidatePolishCachesForUser(userId);
  return { status: 200, jsonBody: answer };
});

function readMoves(body: Record<string, unknown>): {
  moves: { shadeId: number; placeId: number | null }[];
  onlyFrom?: number | null;
} {
  if (body.moves === undefined) {
    if (body.storagePlaceId === undefined) throw new InvalidRequest("storagePlaceId must be an id, or null for no place");
    const placeId = readPlaceId(body.storagePlaceId, "storagePlaceId");
    const shadeIds = readIds(body.shadeIds, "shadeIds", STORAGE_ASSIGN_MAX);
    return { moves: shadeIds.map((shadeId) => ({ shadeId, placeId })) };
  }
  if (body.shadeIds !== undefined) throw new InvalidRequest("Send shadeIds or moves, not both");
  if (body.onlyFrom === undefined) throw new InvalidRequest("onlyFrom must be an id, or null for no place");
  if (!Array.isArray(body.moves)) throw new InvalidRequest("moves must be a list");
  if (body.moves.length > STORAGE_ASSIGN_MAX) throw new InvalidRequest(`moves can have at most ${STORAGE_ASSIGN_MAX} entries`);
  return {
    onlyFrom: readPlaceId(body.onlyFrom, "onlyFrom"),
    moves: body.moves.map((move: unknown) => {
      const { shadeId, storagePlaceId } = (move ?? {}) as Record<string, unknown>;
      return {
        shadeId: readId(shadeId, "moves.shadeId"),
        placeId: readPlaceId(storagePlaceId, "moves.storagePlaceId"),
      };
    }),
  };
}

const assign = handler("storagePlaces.assign", async (request, userId) => {
  const { moves, onlyFrom } = readMoves(await readJsonObject(request));
  if (moves.length === 0) throw new InvalidRequest("Choose at least one polish");
  const answer: StoragePlaceAssignResponse = await change((client) => movePolishes(client, userId, moves, { onlyFrom }));
  if (answer.moved > 0) {
    const shadeIds = answer.undo.map((move) => Number(move.shadeId));
    await invalidatePolishCachesForUser(userId, shadeIds.length > 10 ? "all" : shadeIds);
    trackEvent("storage.polishes_moved", { userId, moved: answer.moved, undo: onlyFrom !== undefined });
  }
  return { status: 200, jsonBody: answer };
});

/** One function per route: the Functions host refuses two on the same template. */
const byMethod =
  (handlers: Record<string, ReturnType<typeof handler>>): ReturnType<typeof handler> =>
  (request, context, userId) =>
    handlers[request.method?.toUpperCase()](request, context, userId);

app.http("storage-places", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "storage-places",
  handler: withCors(withAuth(byMethod({ GET: list, POST: create }))),
});

app.http("storage-places-item", {
  methods: ["PATCH", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "storage-places/{id}",
  handler: withCors(withAuth(byMethod({ PATCH: rename, DELETE: remove }))),
});

app.http("storage-places-order", {
  methods: ["PUT", "OPTIONS"],
  authLevel: "anonymous",
  route: "storage-places/order",
  handler: withCors(withAuth(order)),
});

app.http("storage-places-assign", {
  methods: ["PUT", "OPTIONS"],
  authLevel: "anonymous",
  route: "storage-places/assign",
  handler: withCors(withAuth(assign)),
});
