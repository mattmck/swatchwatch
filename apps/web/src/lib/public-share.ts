/**
 * What the public pages (`/w`, `/l`) show, from the link's token and the answer to it. A stranger reads
 * these messages, so they say what is true and what to do next, without words from the app.
 */
export type PublicShareResult<T> = { ok: true; data: T } | { ok: false; status?: number; code?: string };

export type PublicShareView<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  /** `canRetry`: trying again can help (a failed request, a rate limit), unlike a link that was turned off. */
  | { kind: "unavailable"; title: string; message: string; canRetry: boolean };

export type SharedThing = "wishlist" | "look";

const UNAVAILABLE_TITLE: Record<SharedThing, string> = { wishlist: "Wishlist unavailable", look: "Look unavailable" };
const NOT_FOUND: Record<SharedThing, string> = {
  wishlist:
    "This link doesn't open a wishlist. It may have been turned off or replaced, or part of it may be missing. Ask the person who sent it for a new one.",
  look: "This link doesn't open a look. The look may have been deleted, the link replaced, or part of it may be missing. Ask the person who sent it for a new one.",
};

/** `result` is undefined while loading. No or a malformed token is a link that opens nothing. */
export function publicShareView<T>(
  thing: SharedThing,
  token: string | null,
  result: PublicShareResult<T> | undefined
): PublicShareView<T> {
  const title = UNAVAILABLE_TITLE[thing];
  const unavailable = (message: string, canRetry = false) => ({ kind: "unavailable" as const, title, message, canRetry });
  if (!token) return unavailable(NOT_FOUND[thing]);
  if (!result) return { kind: "loading" };
  if (result.ok) return { kind: "ready", data: result.data };
  if (result.code === "feature_disabled") return unavailable(`Shared ${thing === "look" ? "looks" : "wishlists"} can't be opened right now.`);
  if (result.status === 404) return unavailable(NOT_FOUND[thing]);
  if (result.status === 410) return { ...unavailable(`The person who shared this ${thing} has turned the link off.`), title: "No longer shared" };
  if (result.status === 429) return { ...unavailable("Try again in a minute.", true), title: "Too many visits right now" };
  return unavailable(`We couldn't load this ${thing}. Check your connection and try again.`, true);
}
