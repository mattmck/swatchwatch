/** Owner-scoped private images (`v3` ids, #227), as both apps load them with the owner's bearer token (#1088). */

/** Path of an id that only its owner may fetch. Public catalog images have `v2.` ids. */
export const PRIVATE_IMAGE_PATH_PREFIX = "/api/images/v3.";

/** How one load can end. */
export type PrivateImageOutcome = "ready" | "denied" | "error";

/** HTTP status from the image route → load outcome (401/403 = not the owner, or signed out). */
export function privateImageOutcome(status: number): PrivateImageOutcome {
  if (status >= 200 && status < 300) return "ready";
  return status === 401 || status === 403 ? "denied" : "error";
}
