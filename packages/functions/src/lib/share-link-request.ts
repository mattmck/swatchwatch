import type { HttpRequest } from "@azure/functions";

/** The path of a public share read whose token is in the header: `GET /api/wishlist/shared`, `/api/look/shared`. */
const TOKEN_IN_HEADER = "shared";
const SCHEME = /^Share\s+(\S+)$/i;

/** The token of `Authorization: Share <token>`, the header the web app sends a link's token in; "" without one. */
export function readTokenHeader(request: HttpRequest): string {
  return SCHEME.exec(request.headers.get("authorization")?.trim() ?? "")?.[1] ?? "";
}

/**
 * The token of a public share read. The web app sends it as `Authorization: Share <token>`, because the
 * request log keeps every address and a share token is all it takes to open the list. The token in the path
 * still works, for pages loaded before this.
 *
 * `inHeader`: the address is then the same for every link, so the answer must never be cached.
 */
export function readShareToken(request: HttpRequest): { token: string; inHeader: boolean } {
  const inPath = request.params.token ?? "";
  if (inPath !== TOKEN_IN_HEADER) return { token: inPath, inHeader: false };
  return { token: readTokenHeader(request), inHeader: true };
}
