import type { HttpRequest } from "@azure/functions";
import { NailPhotoInputError } from "./nail-photo-image";
import { readBodyCapped } from "./nail-photo-upload";

/** Largest JSON body of a route that takes a form's worth of fields. */
export const MAX_JSON_BODY_BYTES = 128 * 1024;

/** The request body cannot be used; handlers answer `status` with `message`. */
export class RequestBodyError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 413 = 400
  ) {
    super(message);
    this.name = "RequestBodyError";
  }
}

/**
 * The request's body, at most `maxBytes` of it. A `Content-Length` over the limit is refused unread;
 * without one, or with a false one, the read stops at the limit.
 *
 * @throws RequestBodyError (413) over the limit.
 */
export async function readBytesCapped(request: HttpRequest, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new RequestBodyError("Request body is too large", 413);
  if (Number(request.headers?.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  try {
    return await readBodyCapped(request, maxBytes);
  } catch (error) {
    if (error instanceof NailPhotoInputError && error.status === 413) throw tooLarge();
    throw error;
  }
}

/**
 * The request's JSON body, which must be an object.
 *
 * @throws RequestBodyError 413 over `maxBytes`, 400 when it is not a JSON object.
 */
export async function readJsonObject(
  request: HttpRequest,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown>> {
  let parsed: unknown;
  // A request with no body stream (the unit tests' stand-in) only offers `json()`.
  const bytes = request.body ? await readBytesCapped(request, maxBytes) : null;
  try {
    parsed = bytes ? JSON.parse(bytes.toString("utf8")) : await request.json();
  } catch {
    throw new RequestBodyError("Request body must be valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RequestBodyError("Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}
