/**
 * Validation for what a client sends to the capture routes (#672).
 *
 * A capture photo is re-encoded before it is stored or sent to a model, which drops EXIF (GPS,
 * camera serials, timestamps) and every other block of metadata. It fails closed: bytes that
 * cannot be decoded are refused, never passed on as they came.
 */

/** Decoded-pixel cap (memory and decompression-bomb guard); covers a 48 MP phone original. */
export const CAPTURE_MAX_INPUT_PIXELS = 50_000_000;

/** Largest frame request body: a 5 MB photo as base64, plus its `quality`. */
export const CAPTURE_MAX_FRAME_BODY_BYTES = 8 * 1024 * 1024;
/** Largest start or answer request body. */
export const CAPTURE_MAX_JSON_BODY_BYTES = 64 * 1024;
/** Largest `metadata` or `quality` object, as JSON characters. Both are stored with the session. */
export const CAPTURE_MAX_OBJECT_CHARS = 16 * 1024;
/** Longest answer to a capture question, as JSON characters. It is searched against the catalog. */
export const CAPTURE_MAX_ANSWER_CHARS = 1_000;

/** The photo re-encoded without metadata, or `null` when it cannot be decoded within the cap. */
export async function reencodeCapturePhoto(
  bytes: Buffer,
  maxInputPixels: number = CAPTURE_MAX_INPUT_PIXELS
): Promise<Buffer | null> {
  try {
    const { default: sharp } = await import("sharp");
    return await sharp(bytes, { failOn: "none", limitInputPixels: maxInputPixels }).rotate().toBuffer();
  } catch (error) {
    console.warn(`[capture] Photo could not be decoded: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Whether `value` is longer than `maxChars` once written as JSON. */
export function jsonTooLarge(value: unknown, maxChars: number): boolean {
  return value !== undefined && (JSON.stringify(value)?.length ?? 0) > maxChars;
}

/**
 * Whether the request says its body is over `maxBytes`, so it can be refused before it is parsed.
 * A request without `Content-Length` is let through to the checks on the parsed values.
 */
export function declaredBodyTooLarge(
  request: { headers?: { get(name: string): string | null } },
  maxBytes: number
): boolean {
  return Number(request.headers?.get("content-length") ?? 0) > maxBytes;
}
