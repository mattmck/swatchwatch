import type { PolishImageMatchResponse } from "swatchwatch-shared";
import type { DownscaledImage } from "@/lib/image-downscale";
import type { ImageRegion } from "@/lib/image-region";

/**
 * In-memory home of the last photo match (#105), so that leaving `/polishes/match` for a polish
 * detail page and coming back with the browser's Back button shows the same photo and results.
 *
 * Module scope survives client-side navigation in the App Router but not a reload or a new tab,
 * which is the point: the photo is never written to storage, the URL or the server. Responses
 * are cached per server-side filter key (`matchRequestKey`), so switching back to a scope you
 * already looked at does not re-upload the photo. They are only good while the page stays open: the
 * inventory may change on any other page, so the page asks again when it is returned to (#989).
 */
export interface PhotoMatchSession {
  /** The downscaled photo that was sent (what the results describe). */
  image: DownscaledImage;
  /** The full photo, when `image` is a cropped region of it. */
  fullImage: DownscaledImage | null;
  /** The area of `fullImage` that `image` shows. */
  region: ImageRegion | null;
  responses: Map<string, PolishImageMatchResponse>;
  /** Colors (uppercase hex) whose list was opened with "Show more", so the way back finds its rows. */
  expanded: Set<string>;
}

/** Most filter combinations kept per photo before the oldest is evicted. */
export const PHOTO_MATCH_SESSION_MAX_RESPONSES = 8;

let session: PhotoMatchSession | null = null;

export function getPhotoMatchSession(): PhotoMatchSession | null {
  return session;
}

/** Start a new session for a photo (drops every cached response of the previous one). */
export function startPhotoMatchSession(
  image: DownscaledImage,
  fullImage: DownscaledImage | null = null,
  region: ImageRegion | null = null
): PhotoMatchSession {
  session = { image, fullImage, region, responses: new Map(), expanded: new Set() };
  return session;
}

/** Cache a response for the current photo; ignored when `image` is no longer the current photo. */
export function rememberPhotoMatchResponse(
  image: DownscaledImage,
  key: string,
  response: PolishImageMatchResponse
): void {
  if (!session || session.image !== image) return;
  session.responses.delete(key);
  session.responses.set(key, response);
  while (session.responses.size > PHOTO_MATCH_SESSION_MAX_RESPONSES) {
    const oldest = session.responses.keys().next().value;
    if (oldest === undefined) break;
    session.responses.delete(oldest);
  }
}

/**
 * Forget every cached response except `key`'s. Called after a wishlist / own action: the other
 * scopes' results no longer reflect the inventory (a wishlisted shade now belongs in Wishlist).
 */
export function forgetOtherPhotoMatchResponses(key: string): void {
  if (!session) return;
  for (const cached of [...session.responses.keys()]) {
    if (cached !== key) session.responses.delete(cached);
  }
}

/** Forget every cached response and keep the photo: the inventory may have changed since. */
export function forgetPhotoMatchResponses(): void {
  session?.responses.clear();
}

/** Forget the photo too: it was cleared, or the user signs out. */
export function clearPhotoMatchSession(): void {
  session = null;
}
