import { createHash } from "node:crypto";
import type { HttpResponseInit } from "@azure/functions";
import { toRecord, type CaptureFrameEvidenceRow } from "./capture-evidence";

/**
 * The same capture photo sent again (#713). A client that loses a frame's answer (its own timeout, a
 * dropped connection) sends the identical request once more; reading it again would pay for OCR and
 * the model twice and count one photo as two.
 *
 * A photo is the same when, within one session, the re-encoded bytes, the frame type and the
 * client's `quality` are all equal: a retry sends the request it sent before, while one still that
 * serves two purposes (a barcode frame and the bottom photo) differs in type or surface.
 */
export function capturePhotoKey(
  checksumSha256: string,
  frameType: string,
  quality: Record<string, unknown> | null | undefined
): string {
  return createHash("sha256").update(JSON.stringify([checksumSha256, frameType, quality ?? null])).digest("hex");
}

/** `quality` with the key its frame can be found by; only for a photo that needs no second read. */
export function withPhotoKey(quality: Record<string, unknown> | null, photoKey: string): Record<string, unknown> {
  return { ...(quality ?? {}), ingestion: { ...toRecord(quality?.ingestion), photoKey } };
}

/** The id of the session's stored frame of this very photo, or null. */
export function findRepeatedFrame(frames: readonly CaptureFrameEvidenceRow[], photoKey: string): string | null {
  const stored = frames.find((frame) => toRecord(frame.quality?.ingestion).photoKey === photoKey);
  return stored?.frameId ?? null;
}

/**
 * Photos this instance is reading now, so a repeat that arrives meanwhile waits for the first
 * request's answer. Per instance: a repeat that lands on another one while the first is still being
 * read is read again.
 */
export class PhotosBeingRead {
  private readonly answers = new Map<string, Promise<HttpResponseInit | null>>();

  /** The answer another request for this photo is about to give (null when it fails), if one is running. */
  answerOf(key: string): Promise<HttpResponseInit | null> | undefined {
    return this.answers.get(key);
  }

  /** Claims the photo. Call the result with the answer, or with null when there is none. */
  begin(key: string): (answer: HttpResponseInit | null) => void {
    let settle!: (answer: HttpResponseInit | null) => void;
    const answer = new Promise<HttpResponseInit | null>((resolve) => {
      settle = resolve;
    });
    this.answers.set(key, answer);
    return (value) => {
      if (this.answers.get(key) === answer) this.answers.delete(key);
      settle(value);
    };
  }
}
