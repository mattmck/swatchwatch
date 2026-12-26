/**
 * Validation for what a client sends to the capture routes (#672).
 *
 * A capture photo is re-encoded before it is stored or sent to a model, which drops EXIF (GPS,
 * camera serials, timestamps) and every other block of metadata. It fails closed: bytes that
 * cannot be decoded are refused, never passed on as they came.
 */

import type { HttpRequest } from "@azure/functions";
import pLimit = require("p-limit");
import { NailPhotoInputError } from "./nail-photo-image";
import { readBodyCapped } from "./nail-photo-upload";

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

/** Longest brand, shade name, finish or barcode of a scan. */
export const CAPTURE_MAX_TEXT_FIELD_CHARS = 200;
export const CAPTURE_LONG_TEXT_FIELD_ERROR = `A brand, name, finish or barcode can have at most ${CAPTURE_MAX_TEXT_FIELD_CHARS} characters`;

/**
 * Most photos one scan can hold (#870), and the most of them read back to match it. The apps stop at
 * 6 and the bottle eval at 12; 6 photos that each had to be sent three times are 18.
 */
export const CAPTURE_MAX_SESSION_FRAMES = 30;

/** Formats a photo may really be, whatever type the client declared: the raster ones the upload allows. */
const PHOTO_FORMATS: ReadonlySet<string> = new Set(["jpeg", "png", "webp", "heif", "gif"]);

/**
 * Whether the bytes begin like one of `PHOTO_FORMATS`. Looked at before the decoder sees them: even
 * reading the header of an SVG parses the whole document, and drawing one is not bounded by its size
 * nor stopped by the decode timeout, which only looks between the parts it draws.
 */
function startsLikePhoto(bytes: Buffer): boolean {
  const ascii = (from: number, to: number) => bytes.toString("latin1", from, to);
  return (
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    ascii(0, 8) === "\x89PNG\r\n\x1a\n" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    (bytes[0] === 0 && ascii(4, 8) === "ftyp") ||
    ascii(0, 4) === "GIF8"
  );
}

/** Capture photos decoded at once per instance; more wait their turn (memory and CPU). */
export const CAPTURE_MAX_CONCURRENT_DECODES = 2;
const decodeLimit = pLimit(CAPTURE_MAX_CONCURRENT_DECODES);
/** Longest one decode may run. A 48 MP original takes well under this. */
export const CAPTURE_DECODE_TIMEOUT_SECONDS = 10;

/**
 * The photo re-encoded without metadata, or `null` when it is not a photo format, cannot be decoded
 * within the cap, or takes too long. The re-encoding itself must not change: its bytes are what the
 * reader and the model get.
 */
export async function reencodeCapturePhoto(
  bytes: Buffer,
  maxInputPixels: number = CAPTURE_MAX_INPUT_PIXELS
): Promise<Buffer | null> {
  if (!startsLikePhoto(bytes)) {
    console.warn("[capture] Photo refused: not a supported format");
    return null;
  }
  return decodeLimit(async () => {
    try {
      const { default: sharp } = await import("sharp");
      const { format } = await sharp(bytes, { failOn: "none", limitInputPixels: maxInputPixels }).metadata();
      if (!format || !PHOTO_FORMATS.has(format)) throw new Error(`unsupported format ${format ?? "unknown"}`);
      return await sharp(bytes, { failOn: "none", limitInputPixels: maxInputPixels })
        .rotate()
        .timeout({ seconds: CAPTURE_DECODE_TIMEOUT_SECONDS })
        .toBuffer();
    } catch (error) {
      console.warn(`[capture] Photo could not be decoded: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  });
}

/** Whether `value` is longer than `maxChars` once written as JSON. */
export function jsonTooLarge(value: unknown, maxChars: number): boolean {
  return value !== undefined && (JSON.stringify(value)?.length ?? 0) > maxChars;
}

/** The keys evidence is read from (`lib/capture-evidence.ts`): each is searched against the catalog. */
const EVIDENCE_TEXT_KEYS = ["gtin", "upc", "ean", "gtinFormat", "barcodeFormat", "brand", "shadeName", "name", "finish"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether a session's `metadata`, a frame's `quality` or an answer holds a brand, name, finish or
 * barcode over `CAPTURE_MAX_TEXT_FIELD_CHARS`, in any place evidence is read from. The limit on the
 * whole object is not enough: one field could take all of it, and a catalog search costs more the
 * longer its text is.
 */
export function hasLongTextField(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const answers = isRecord(value.answers) ? value.answers : {};
  return [value, value.extracted, answers, answers.brand_shade]
    .filter(isRecord)
    .some((record) =>
      EVIDENCE_TEXT_KEYS.some((key) => {
        const text = record[key];
        return typeof text === "string" && text.length > CAPTURE_MAX_TEXT_FIELD_CHARS;
      })
    );
}

/** What was read off a photo, each text cut to the same limit. */
export function clipExtractedText(extracted: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(extracted).map(([key, value]) => [
      key,
      // By character, not code unit: half an emoji cannot be stored as JSON.
      typeof value === "string" ? [...value].slice(0, CAPTURE_MAX_TEXT_FIELD_CHARS).join("") : value,
    ])
  );
}

/** The request body is over the route's limit: answered 413. */
export class CaptureBodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large");
    this.name = "CaptureBodyTooLargeError";
  }
}

/**
 * The request's JSON body, at most `maxBytes` of it (#759). A `Content-Length` over the limit is
 * refused unread; without one, or with a false one, the read stops at the limit. The Functions host
 * holds the whole body before a handler runs (its own cap applies there), so this bounds what the
 * worker copies and parses, not what the host receives. Core Tools hands over no body at all for a
 * chunked request, so there it is the invalid JSON of an empty one.
 *
 * @throws CaptureBodyTooLargeError over the limit; a SyntaxError when the body is not JSON.
 */
export async function readCaptureJson(request: HttpRequest, maxBytes: number): Promise<unknown> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw new CaptureBodyTooLargeError();
  if (!request.body) return request.json();
  let bytes: Buffer;
  try {
    bytes = await readBodyCapped(request, maxBytes);
  } catch (error) {
    if (error instanceof NailPhotoInputError && error.status === 413) throw new CaptureBodyTooLargeError();
    throw error;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
