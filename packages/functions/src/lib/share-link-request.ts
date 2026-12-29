import type { HttpRequest } from "@azure/functions";

const SCHEME = /^Share\s+(\S+)$/i;

/** The token of `Authorization: Share <token>`, the header a link's token may come in; "" without one. */
export function readTokenHeader(request: Pick<HttpRequest, "headers">): string {
  return SCHEME.exec(request.headers.get("authorization")?.trim() ?? "")?.[1] ?? "";
}
