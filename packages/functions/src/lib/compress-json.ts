import type { HttpHandler } from "./http";
import { appendVary } from "./http";
import { gzip } from "node:zlib";
import { promisify } from "node:util";

const gzipAsync = promisify(gzip);

/** Below this a response fits in a packet or two and gains nothing. */
export const COMPRESS_MIN_BYTES = 2_048;

/** Whether `Accept-Encoding` allows gzip (`gzip;q=0` refuses it). */
export function acceptsGzip(header: string | null | undefined): boolean {
  return (header ?? "").split(",").some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    return name.trim() === "gzip" && !params.some((param) => /^\s*q=0(\.0*)?\s*$/.test(param));
  });
}

/**
 * Gzips a handler's `jsonBody` for clients that accept it. Neither the Functions host nor Azure's
 * front end compresses JSON, and a polish list repeats its field names on every row: 250 rows are
 * 298 KB plain and 40 KB compressed, which is what a phone waits for.
 */
export function withGzipJson(handler: HttpHandler): HttpHandler {
  return async (request, context) => {
    const response = await handler(request, context);
    if (response.jsonBody === undefined) return response;
    const headers = new Headers(response.headers ?? {});
    appendVary(headers, "Accept-Encoding");
    if (!acceptsGzip(request.headers.get("accept-encoding"))) return { ...response, headers };
    const json = Buffer.from(JSON.stringify(response.jsonBody));
    if (json.byteLength < COMPRESS_MIN_BYTES) return { ...response, headers };
    const { jsonBody: _jsonBody, ...rest } = response;
    headers.set("Content-Type", "application/json");
    headers.set("Content-Encoding", "gzip");
    return { ...rest, headers, body: await gzipAsync(json) };
  };
}
