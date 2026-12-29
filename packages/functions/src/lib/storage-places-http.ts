import type { HttpResponseInit } from "@azure/functions";
import type { StoragePlaceErrorResponse } from "swatchwatch-shared";
import { parseIdText } from "./polish-request";
import { isPlaceDeletedMeanwhile, StoragePlaceError } from "./storage-places";

/** The answer to a request that names a place that is not the caller's, or a name they have already; else null. */
export function storagePlaceAnswer(thrown: unknown): HttpResponseInit | null {
  const error = isPlaceDeletedMeanwhile(thrown) ? new StoragePlaceError("place_not_found") : thrown;
  if (!(error instanceof StoragePlaceError)) return null;
  const body: StoragePlaceErrorResponse = {
    error: error.message,
    code: error.code,
    ...(error.place ? { place: error.place } : {}),
  };
  return { status: error.status, jsonBody: body };
}

/**
 * `storagePlaceId` of a scan's save ("Putting these in: Bin 3"). One that is no id at all is as unknown as one
 * that is somebody else's, so it gets the same answer.
 */
export function readScanPlace(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const id = typeof value === "string" || typeof value === "number" ? parseIdText(String(value)) : null;
  if (id === null) throw new StoragePlaceError("place_not_found");
  return id;
}
