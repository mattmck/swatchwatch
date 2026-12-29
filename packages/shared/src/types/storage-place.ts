/**
 * Storage places (#1117): which bin, box or drawer a polish lives in. The names are the user's own words, so
 * they are sent to nobody but their owner: never on a shared page, in telemetry, in a log or to a model.
 */

/** The place on a polish: what a list row needs. */
export interface StoragePlaceRef {
  id: string;
  name: string;
}

export interface StoragePlace extends StoragePlaceRef {
  /** Polishes the user has (`owned` or `destash`) that live here. */
  count: number;
}

/** `GET /api/storage-places`, and the answer to a new order. In the user's own order. */
export interface StoragePlacesResponse {
  places: StoragePlace[];
  /** Polishes the user has that live nowhere. */
  withoutPlace: number;
}

/** `POST /api/storage-places`. */
export interface StoragePlaceCreateRequest {
  name: string;
  /** The Undo of a delete: the place comes back where it was, with the polishes that still have no place. */
  undoDelete?: { position: number; shadeIds: string[] };
}

/** `PATCH /api/storage-places/{id}`. */
export interface StoragePlaceRenameRequest {
  name: string;
}

/** The answer to a new or renamed place: that place, and all of them as they are now. */
export interface StoragePlaceSavedResponse extends StoragePlacesResponse {
  place: StoragePlace;
}

/** `DELETE /api/storage-places/{id}`. */
export interface StoragePlaceDeleteResponse extends StoragePlacesResponse {
  deleted: {
    name: string;
    /** What `undoDelete` takes to bring it back. Null when more polishes lived here than one undo can carry. */
    undo: { position: number; shadeIds: string[] } | null;
    /** Polishes the user has that lived here and have no place now. */
    count: number;
  };
}

/** `PUT /api/storage-places/order`: the ids in the new order. A place left out comes after them, as it was. */
export interface StoragePlaceOrderRequest {
  ids: string[];
}

export interface StoragePlaceMove {
  shadeId: string;
  /** Null: no place. */
  storagePlaceId: string | null;
}

/**
 * `PUT /api/storage-places/assign`, at most `STORAGE_ASSIGN_MAX` polishes. Either one place for all of them, or
 * the Undo of an earlier move: `moves` as that answer's `undo` gave them, written only where the polish still
 * lives in `onlyFrom`.
 */
export type StoragePlaceAssignRequest =
  | { shadeIds: string[]; storagePlaceId: string | null }
  | { moves: StoragePlaceMove[]; onlyFrom: string | null };

export interface StoragePlaceAssignResponse {
  /** Polishes that live somewhere else now. */
  moved: number;
  /** Polishes that lived there already; for an Undo, that are back already. */
  already: number;
  /** Polishes left alone: the user does not have them, or (Undo) they were moved again since. */
  skipped: number;
  /** Where the moved ones lived before; send it back as `moves` to undo the move. */
  undo: StoragePlaceMove[];
}

/** `code` of a 409 or 404 of the storage places routes, and of a save that names a place. */
export const STORAGE_PLACE_ERROR_CODES = ["place_name_taken", "too_many_places", "place_not_found"] as const;
export type StoragePlaceErrorCode = (typeof STORAGE_PLACE_ERROR_CODES)[number];

export interface StoragePlaceErrorResponse {
  error: string;
  code: StoragePlaceErrorCode;
  /** With `place_name_taken`: the place that has the name, so the app can offer it. */
  place?: StoragePlaceRef;
}
