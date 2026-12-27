import { useCallback, useEffect, useState } from "react";
import { API_BASE_URL, getAuthHeaders } from "./api";

/**
 * Owner-scoped private image ids minted by the Functions API (#227) look like
 * `/api/images/v3.<payload>.<exp>.<uid>.<sig>`. Serving one requires the
 * owner's bearer token, which `<img src>` cannot send, so these are fetched
 * with `Authorization` and rendered through an object URL instead.
 *
 * Public catalog images keep `v2.` ids and render with a plain `<img>`.
 */
const PRIVATE_IMAGE_PATH_PREFIX = "/api/images/v3.";

/** Base used only to parse relative URLs; never fetched. */
const RELATIVE_URL_BASE = "http://relative.invalid";
const RELATIVE_URL_ORIGIN = new URL(RELATIVE_URL_BASE).origin;

/**
 * Origin of the API base URL `api.ts` calls. The API mints image ids against
 * the origin of the request it serves, so this is the only absolute origin a
 * private id can legitimately carry. A relative base resolves against
 * `window.location.origin`; without a window (SSR) it yields `null`, so only
 * relative image URLs count as private there.
 */
export function defaultApiOrigin(): string | null {
  const windowOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
  try {
    return new URL(API_BASE_URL, windowOrigin).origin;
  } catch {
    return null;
  }
}

export type PrivateImageStatus = "idle" | "loading" | "ready" | "denied" | "error";

export interface PrivateImageState {
  status: PrivateImageStatus;
  objectUrl: string | null;
}

/** Terminal states a single private-image load can end in. */
export type PrivateImageOutcome = Extract<PrivateImageStatus, "ready" | "denied" | "error">;

const IDLE_STATE: PrivateImageState = { status: "idle", objectUrl: null };
const LOADING_STATE: PrivateImageState = { status: "loading", objectUrl: null };

/**
 * True when `url` points at an owner-scoped `v3` image id that is safe to
 * fetch with the bearer token: the path starts with `/api/images/v3.` and the
 * URL is either relative or on `apiOrigin` (default: the API base URL's
 * origin). The same path on any other host is not private, so it renders as a
 * plain `<img>` and no token is sent. False for `v2` ids, data/blob URLs and
 * unparsable input.
 */
export function isPrivateImageUrl(
  url: string,
  apiOrigin: string | null = defaultApiOrigin()
): boolean {
  if (typeof url !== "string" || url.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(url, RELATIVE_URL_BASE);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (!parsed.pathname.startsWith(PRIVATE_IMAGE_PATH_PREFIX)) {
      return false;
    }
    if (parsed.origin === RELATIVE_URL_ORIGIN) {
      return true;
    }
    return apiOrigin !== null && parsed.origin === apiOrigin;
  } catch {
    return false;
  }
}

/**
 * `url` with the image route's resize parameters: a square crop of `size` px, as WebP. Asked for by
 * small tiles, so a page of 20 photos does not fetch 20 full-size ones.
 */
export function squareImageUrl(url: string, size: number): string {
  const params = `w=${size}&h=${size}&fit=cover&fm=webp`;
  return `${url}${url.includes("?") ? "&" : "?"}${params}`;
}

/** After this a load that has not settled counts as failed, so a tile never spins for ever. */
export const PRIVATE_IMAGE_TIMEOUT_MS = 30_000;

/** Map an HTTP status from the image route to the load outcome. */
export function classifyPrivateImageResponse(status: number): PrivateImageOutcome {
  if (status >= 200 && status < 300) {
    return "ready";
  }
  if (status === 401 || status === 403) {
    return "denied";
  }
  return "error";
}

export interface PrivateImageLoaderDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** Auth headers for the fetch; `admin` asks for the admin token, as admin API calls do. */
  getHeaders: (options: { admin: boolean }) => Promise<Record<string, string>>;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (objectUrl: string) => void;
}

function defaultLoaderDeps(): PrivateImageLoaderDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    getHeaders: (options) => getAuthHeaders(options),
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (objectUrl) => URL.revokeObjectURL(objectUrl),
  };
}

export interface PrivateImageLoadOptions {
  /**
   * Fetch with the admin token (`getAuthHeaders({ admin: true })`) for media an admin uploaded
   * through an admin API, such as Bottle Eval frames. It only differs from the default under dev
   * bypass, where admin calls use `NEXT_PUBLIC_AUTH_DEV_ADMIN_USER_ID`; a real session has one token.
   */
  admin?: boolean;
  /** Give up after this long; default `PRIVATE_IMAGE_TIMEOUT_MS`. */
  timeoutMs?: number;
}

export interface PrivateImageLoad {
  /** Abort the request (if still in flight) and revoke any object URL created. */
  dispose: () => void;
  /** Settles once the load has finished or been abandoned; never rejects. */
  done: Promise<void>;
}

/**
 * Framework-agnostic loader behind `usePrivateImage`. Fetches `url` with the
 * auth headers and reports exactly one terminal state through `onSettled`,
 * unless `dispose()` is called first, in which case nothing is reported and
 * any object URL is revoked.
 */
export function loadPrivateImage(
  url: string,
  onSettled: (state: PrivateImageState) => void,
  deps: PrivateImageLoaderDeps = defaultLoaderDeps(),
  options: PrivateImageLoadOptions = {}
): PrivateImageLoad {
  const controller = new AbortController();
  /** Set once an outcome was reported or the load was abandoned; nothing is reported after that. */
  let closed = false;
  let objectUrl: string | null = null;

  const settle = (state: PrivateImageState) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    onSettled(state);
  };
  const timer = setTimeout(() => {
    settle({ status: "error", objectUrl: null });
    controller.abort();
  }, options.timeoutMs ?? PRIVATE_IMAGE_TIMEOUT_MS);

  const done = (async () => {
    try {
      const headers = await deps.getHeaders({ admin: options.admin === true });
      if (closed) return;
      const response = await deps.fetch(url, { headers, signal: controller.signal });
      if (closed) return;

      const outcome = classifyPrivateImageResponse(response.status);
      if (outcome !== "ready") {
        settle({ status: outcome, objectUrl: null });
        return;
      }

      const blob = await response.blob();
      if (closed) return;
      objectUrl = deps.createObjectURL(blob);
      settle({ status: "ready", objectUrl });
    } catch {
      settle({ status: "error", objectUrl: null });
    }
  })();

  return {
    dispose: () => {
      closed = true;
      clearTimeout(timer);
      controller.abort();
      if (objectUrl) {
        deps.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    },
    done,
  };
}

/**
 * Load an owner-scoped private image with the current user's bearer token.
 *
 * Non-private or empty URLs return `idle` with no object URL, and callers
 * should render the plain URL. Private URLs return `loading`, then `ready`
 * with an object URL, `denied` on 401/403, or `error` otherwise (a load that takes too
 * long included); `retry` asks again. The object
 * URL is revoked when `url` changes or the component unmounts, and responses
 * for a previous `url` are ignored.
 */
export function usePrivateImage(
  url: string | null | undefined,
  options: Pick<PrivateImageLoadOptions, "admin"> = {}
): PrivateImageState & { retry: () => void } {
  const privateUrl = url && isPrivateImageUrl(url) ? url : null;
  const admin = options.admin === true;
  const [settled, setSettled] = useState<{ url: string; state: PrivateImageState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    if (!privateUrl) return;
    const load = loadPrivateImage(
      privateUrl,
      (state) => setSettled({ url: privateUrl, state }),
      undefined,
      { admin }
    );
    return () => {
      load.dispose();
      // Drop the (now revoked) object URL so a later return to this url
      // shows `loading` instead of a dead blob reference.
      setSettled((current) => (current?.url === privateUrl ? null : current));
    };
  }, [privateUrl, admin, attempt]);

  if (!privateUrl) return { ...IDLE_STATE, retry };
  if (!settled || settled.url !== privateUrl) return { ...LOADING_STATE, retry };
  return { ...settled.state, retry };
}
