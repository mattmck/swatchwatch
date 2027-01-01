/**
 * Typed SwatchWatch API client for the mobile app, mirroring `apps/web/src/lib/api.ts`
 * (same routes, same `swatchwatch-shared` request/response types, same `ApiError`).
 * Only the endpoints the app uses are here; add more by copying the web function.
 */
import {
  ACCOUNT_DELETE_CONFIRMATION,
  LOOK_SHARE_FEATURE_DISABLED_CODE,
  isNoAccountError,
  type AccountCreateRequest,
  type AccountProfile,
  type DeleteAccountRequest,
  type DeleteAccountResponse,
  type PolishImportCommitResponse,
  type PolishImportCreateRequest,
  type PolishImportDecision,
  type PolishImportSession,
  type CaptureAnswerRequest,
  type CaptureAnswerResponse,
  type CaptureCheckResponse,
  type CaptureDismissResponse,
  type CaptureFinalizeResponse,
  type CaptureFrameRequest,
  type CaptureFrameResponse,
  type CaptureStartRequest,
  type CaptureStartResponse,
  type CaptureStatusResponse,
  type CatalogSearchResponse,
  type CatalogShadeDetail,
  type CollectionExportFormat,
  type CollectionStatsResponse,
  type ColorFamily,
  type FeatureFlagsResponse,
  type FinishTypeListResponse,
  type GapSquaresResponse,
  type Manicure,
  type ManicureCreateRequest,
  type ManicureDeleteResponse,
  type ManicureFilters,
  type ManicureListResponse,
  type ManicureMutationResponse,
  type ManicurePhotoResponse,
  type ManicureUpdateRequest,
  type NailPhotoResponse,
  type NailPhotoUploadRequest,
  type Polish,
  type PolishCreateRequest,
  type PolishCreateResponse,
  type PolishDeleteRequest,
  type PolishDeleteResponse,
  type PolishDupesResponse,
  type PolishFilters,
  type PolishImageMatchRequest,
  type PolishImageMatchResponse,
  type PolishListResponse,
  type PolishStatus,
  type PolishUpdateRequest,
  type StoragePlaceAssignRequest,
  type StoragePlaceAssignResponse,
  type StoragePlaceCreateRequest,
  type StoragePlaceSavedResponse,
  type StoragePlacesResponse,
  type SavedLook,
  type SavedLookInput,
  type SavedLookRenameRequest,
  type LookShareListResponse,
  type SavedLookListResponse,
  heldPolishQuery,
  type HeldPolishResponse,
} from "swatchwatch-shared";
import { API_BASE_URL } from "@/config/env";
import { getAuthorizationHeader, notifySessionExpired } from "@/auth/auth-token";
import { collectionExportPath } from "@/lib/collection-export";
import { collectionWrite } from "@/lib/collection-writes";

export { API_BASE_URL };

export class ApiError extends Error {
  /**
   * @param status HTTP status (0 = the request never reached the API).
   * @param message Server `error`/`message` text, shown to users as-is.
   * @param body Parsed JSON error body when the server sent one.
   */
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** No address in it: that means nothing to the people who read it. */
const UNREACHABLE = "Can't reach SwatchWatch. Check your connection and try again.";

/** Default timeout; capture frames get longer (uploads on cellular). */
const DEFAULT_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Send the caller's credentials (default true). Catalog reads are anonymous. */
  auth?: boolean;
  /** Override the Authorization header (used to validate a token before storing it). */
  authorization?: string;
  timeoutMs?: number;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  let authorization: string | null = options.authorization ?? null;
  if (authorization === null && options.auth !== false) {
    try {
      authorization = await getAuthorizationHeader();
    } catch {
      throw new ApiError(0, "Couldn't renew your sign-in. Check your connection and try again.");
    }
  }
  if (authorization) headers.Authorization = authorization;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new ApiError(
      0,
      aborted ? "The request timed out. Check your connection and try again." : UNREACHABLE,
    );
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 204) return undefined as T;
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
    if (response.status === 401 && authorization && options.authorization === undefined) {
      // The session's token was refused: send the user back to sign-in. A request sent without
      // a token (a screen refetching just after sign-out) has no session to expire.
      notifySessionExpired(isNoAccountError({ status: 401, body }) ? "no_account" : undefined);
    }
    throw new ApiError(response.status, body?.error || body?.message || `Request failed (${response.status})`, body);
  }
  return (await response.json()) as T;
}

function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const entries = Object.entries(params).filter(
    (entry): entry is [string, string | number | boolean] => entry[1] !== undefined && entry[1] !== null && entry[1] !== "",
  );
  if (entries.length === 0) return "";
  return `?${entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&")}`;
}

// ── Auth ────────────────────────────────────────────────────────────────────

/** `POST /api/auth/validate` response (see packages/functions/src/functions/auth.ts). */
export interface AuthValidateResponse {
  valid: boolean;
  userId?: number;
  email?: string;
  role?: string;
  error?: string;
  /** `account_suspended` (403) when an admin suspended the account. */
  code?: string;
}

/** Validate a bearer header with the API, exactly as the web does for its session. */
export async function validateAuth(authorization: string): Promise<AuthValidateResponse> {
  try {
    return await apiRequest<AuthValidateResponse>("/auth/validate", { method: "POST", authorization });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      const body = (error.body ?? {}) as AuthValidateResponse;
      return { valid: false, error: body.error ?? error.message, code: body.code };
    }
    throw error;
  }
}

// ── Account ─────────────────────────────────────────────────────────────────

/** `POST /api/account`: starts the account of a sign-in that has none, before that sign-in is stored. */
export function startAccount(authorization: string, displayName: string): Promise<AccountProfile> {
  const body: AccountCreateRequest = { displayName };
  return apiRequest<AccountProfile>("/account", { method: "POST", body, authorization });
}

/**
 * `DELETE /api/account` (#539): deletes everything the signed-in user owns. Only the delete-account
 * screen calls this, after its two confirmations. The longer timeout covers removing the photos.
 */
export function deleteAccount(): Promise<DeleteAccountResponse> {
  return apiRequest<DeleteAccountResponse>("/account", {
    method: "DELETE",
    body: { confirm: ACCOUNT_DELETE_CONFIRMATION } satisfies DeleteAccountRequest,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

// ── Polishes ────────────────────────────────────────────────────────────────

export function listPolishes(filters: PolishFilters = {}): Promise<PolishListResponse> {
  return apiRequest<PolishListResponse>(
    `/polishes${query({
      search: filters.search,
      brand: filters.brand,
      finish: filters.finish,
      finishes: filters.finishes?.length ? filters.finishes.join(",") : undefined,
      scope: filters.scope && filters.scope !== "all" ? filters.scope : undefined,
      status: filters.status?.length ? filters.status.join(",") : undefined,
      untried: filters.untried ? "true" : undefined,
      place: filters.place,
      family: filters.families?.length ? filters.families.join(",") : undefined,
      category: filters.categories?.length ? filters.categories.join(",") : undefined,
      nearHex: filters.nearHex?.length ? filters.nearHex.map((hex) => hex.replace(/^#/, "").toUpperCase()).join(",") : undefined,
      gap: filters.gap,
      availability: filters.availability && filters.availability !== "all" ? filters.availability : undefined,
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );
}

/** How many polishes the user could add per square of the gap map (`GET /api/catalog/gap-squares`). */
export function getGapSquares(): Promise<GapSquaresResponse> {
  return apiRequest<GapSquaresResponse>("/catalog/gap-squares");
}

const LIST_ALL_PAGE_SIZE = 250;

/** Every row of a filter set, walking the paged API (web: `listAllPolishes`). */
export async function listAllPolishes(filters: Omit<PolishFilters, "page" | "pageSize"> = {}): Promise<Polish[]> {
  const first = await listPolishes({ ...filters, page: 1, pageSize: LIST_ALL_PAGE_SIZE });
  const totalPages = Math.ceil(first.total / LIST_ALL_PAGE_SIZE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) =>
      listPolishes({ ...filters, page: i + 2, pageSize: LIST_ALL_PAGE_SIZE }),
    ),
  );
  const byId = new Map([...first.polishes, ...rest.flatMap((page) => page.polishes)].map((p) => [p.id, p]));
  return [...byId.values()];
}

/** One polish by shade id (the caller's inventory fields when they have a row). */
export function getPolish(id: string | number): Promise<Polish> {
  return apiRequest<Polish>(`/polishes/${encodeURIComponent(String(id))}`);
}

/**
 * `POST /api/polishes`: the manual add form. Creates (or matches by brand + name) the shade and
 * the caller's inventory row; a `barcode` is remembered for the caller only (#21). `saved` says what
 * was done: read it with `savedOf` before saying anything about bottles.
 */
export function createPolish(data: PolishCreateRequest): Promise<PolishCreateResponse> {
  return collectionWrite(apiRequest<PolishCreateResponse>("/polishes", { method: "POST", body: data }), { polish: (p) => p });
}

/** Server feature flags (`GET /api/config/flags`, anonymous: no auth header). */
export function getFeatureFlags(): Promise<FeatureFlagsResponse> {
  return apiRequest<FeatureFlagsResponse>("/config/flags", { auth: false });
}

/**
 * The user-facing features as the signed-in person sees them (#969, #991). Read them with
 * `useUserFeatures`. Without a token the server would answer for a stranger, and that would be kept.
 */
export async function getUserFeatures(): Promise<Pick<FeatureFlagsResponse, "features" | "featuresUnavailable">> {
  const authorization = await getAuthorizationHeader();
  if (!authorization) throw new ApiError(0, "Not signed in.");
  return apiRequest<FeatureFlagsResponse>("/config/flags", { authorization });
}

/** Public finish reference rows (`GET /api/reference/finishes`, no auth). */
export function listReferenceFinishTypes(): Promise<FinishTypeListResponse> {
  return apiRequest<FinishTypeListResponse>("/reference/finishes", { auth: false });
}

/**
 * `PUT /api/polishes/{shadeId}`: inventory quick actions. On a shade the caller has no row
 * for, this creates one (how Search's "Add" / "Wishlist" work, like the web). A status or a bottle count
 * goes through `changePolish` (`lib/use-polish-status.ts`), which sends the condition (`expected`).
 */
export function updatePolish(id: string | number, data: PolishUpdateRequest): Promise<Polish> {
  return collectionWrite(apiRequest<Polish>(`/polishes/${encodeURIComponent(String(id))}`, { method: "PUT", body: data }), {
    polish: (p) => p,
  });
}

/**
 * Take a polish off the caller's list. The app only does it through `changePolish` (`lib/polish-write.ts`), always
 * with `expected`, and in two ways:
 * - `takeOffWishlist`, with `offWishlist`: the polish goes back to where it was before the wishlist, and one with
 *   something of the user's own that was nowhere is refused until they `confirmed` it.
 * - `undoStatus`, the Undo of an add (#1142), a plain delete that is never `confirmed`: refused when something of
 *   the user's own is on the polish, whatever the app knew.
 */
export function deletePolish(id: string | number, request?: PolishDeleteRequest): Promise<PolishDeleteResponse> {
  return collectionWrite(apiRequest<PolishDeleteResponse>(`/polishes/${encodeURIComponent(String(id))}`, { method: "DELETE", body: request }), {
    polish: (answer) => answer.polish,
  });
}

// ── Storage places (#1117) ──────────────────────────────────────────────────

/** The caller's places in their order, with how many polishes live in each. */
export function listStoragePlaces(): Promise<StoragePlacesResponse> {
  return apiRequest<StoragePlacesResponse>("/storage-places");
}

export function createStoragePlace(data: StoragePlaceCreateRequest): Promise<StoragePlaceSavedResponse> {
  return apiRequest<StoragePlaceSavedResponse>("/storage-places", { method: "POST", body: data });
}

/** Put polishes in a place, in none, or (with `moves`) back where they were. */
export function assignStoragePlace(data: StoragePlaceAssignRequest): Promise<StoragePlaceAssignResponse> {
  return collectionWrite(apiRequest<StoragePlaceAssignResponse>("/storage-places/assign", { method: "PUT", body: data }), {
    // There already is news too: another device put it there, and the lists may show where it was.
    wrote: (answer) => answer.moved + answer.already > 0,
  });
}

/** Owned near-dupes of a shade (#265). */
export function getHeldPolish(add: Parameters<typeof heldPolishQuery>[0]): Promise<HeldPolishResponse> {
  return apiRequest<HeldPolishResponse>(`/polishes-held?${heldPolishQuery(add)}`);
}

export function getPolishDupes(id: string | number, options?: { limit?: number }): Promise<PolishDupesResponse> {
  return apiRequest<PolishDupesResponse>(
    `/polishes/${encodeURIComponent(String(id))}/dupes${query({ limit: options?.limit })}`,
  );
}

/** Match owned polishes to a photo's dominant colors (#105). `image` is a base64 data URL. */
export function matchPolishesToImage(
  image: string,
  options?: Omit<PolishImageMatchRequest, "image">,
): Promise<PolishImageMatchResponse> {
  return apiRequest<PolishImageMatchResponse>("/polishes/match-image", {
    method: "POST",
    body: { image, ...options } satisfies PolishImageMatchRequest,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

// ── Mani log ────────────────────────────────────────────────────────────────

/** The caller's manicures, newest first (`GET /api/manicures`). */
export function listManicures(filters: ManicureFilters = {}): Promise<ManicureListResponse> {
  return apiRequest<ManicureListResponse>(
    `/manicures${query({
      from: filters.from,
      to: filters.to,
      shadeId: filters.shadeId,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );
}

/** One mani as it is now (`GET /api/manicures/{id}`). */
export function getManicure(id: string | number): Promise<Manicure> {
  return apiRequest<Manicure>(`/manicures/${encodeURIComponent(String(id))}`);
}

/** Log a mani. Screens go through `lib/log-mani.ts`, which keeps the `clientRequestId` across retries. */
export function createManicure(data: ManicureCreateRequest): Promise<ManicureMutationResponse> {
  return collectionWrite(apiRequest<ManicureMutationResponse>("/manicures", { method: "POST", body: data }), { manis: true });
}

/** Change a mani (`PATCH /api/manicures/{id}`). */
export function updateManicure(id: string | number, data: ManicureUpdateRequest): Promise<ManicureMutationResponse> {
  return collectionWrite(apiRequest<ManicureMutationResponse>(`/manicures/${encodeURIComponent(String(id))}`, { method: "PATCH", body: data }), {
    manis: true,
  });
}

/** Delete a mani. Screens go through `lib/quick-log.ts`, which reads it first and says what can be undone. */
export function deleteManicure(id: string | number): Promise<ManicureDeleteResponse> {
  return collectionWrite(apiRequest<ManicureDeleteResponse>(`/manicures/${encodeURIComponent(String(id))}`, { method: "DELETE" }), {
    manis: true,
  });
}

// ── Saved looks ─────────────────────────────────────────────────────────────

/** The caller's saved looks, newest first (`GET /api/looks`). */
export async function listSavedLooks(): Promise<SavedLook[]> {
  return (await apiRequest<SavedLookListResponse>("/looks")).looks;
}

/** Save (or re-save) a look (`POST /api/looks`); at 30 looks the server refuses a new one with 409. */
export function saveLook(look: SavedLookInput): Promise<SavedLook> {
  return apiRequest<SavedLook>("/looks", {
    method: "POST",
    body: { id: look.id, templateId: look.templateId, name: look.name, vibe: look.vibe, steps: look.steps },
  });
}

/** Name a saved look (`PATCH /api/looks`). Its key, and so its share link, stays; the name is never on the public page. */
export function renameSavedLook(id: string, name: string): Promise<SavedLook> {
  return apiRequest<SavedLook>("/looks", { method: "PATCH", body: { id, name } satisfies SavedLookRenameRequest });
}

/** Delete a saved look by its look key (`DELETE /api/looks?key=`). A 404 (already gone) resolves. */
export async function deleteSavedLook(key: string): Promise<void> {
  try {
    await apiRequest<void>(`/looks${query({ key })}`, { method: "DELETE" });
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
}

/** The keys of the saved looks that have a live share link; none while sharing looks is switched off. */
export async function listSharedLookKeys(): Promise<ReadonlySet<string>> {
  try {
    const { shares } = await apiRequest<LookShareListResponse>("/look-share");
    return new Set(shares.map((share) => share.lookKey));
  } catch (error) {
    if (error instanceof ApiError && (error.body as { code?: unknown } | undefined)?.code === LOOK_SHARE_FEATURE_DISABLED_CODE) return new Set();
    throw error;
  }
}

// ── Catalog (anonymous) ─────────────────────────────────────────────────────

export function searchCatalog(
  q: string,
  options?: { limit?: number; families?: ColorFamily[] },
): Promise<CatalogSearchResponse> {
  return apiRequest<CatalogSearchResponse>(
    `/catalog/search${query({
      q,
      limit: options?.limit,
      family: options?.families?.length ? options.families.join(",") : undefined,
    })}`,
    { auth: false },
  );
}

export function getShade(id: string | number): Promise<CatalogShadeDetail> {
  return apiRequest<CatalogShadeDetail>(`/catalog/shade/${encodeURIComponent(String(id))}`, { auth: false });
}

// ── Capture (Rapid Add) ─────────────────────────────────────────────────────

export function startCapture(data: CaptureStartRequest = {}): Promise<CaptureStartResponse> {
  return apiRequest<CaptureStartResponse>("/capture/start", { method: "POST", body: data });
}

/** Upload one frame. `imageBlobUrl` is a base64 `data:image/jpeg` URL (≤ 5 MB). */
export function addCaptureFrame(captureId: string, data: CaptureFrameRequest): Promise<CaptureFrameResponse> {
  return apiRequest<CaptureFrameResponse>(`/capture/${encodeURIComponent(captureId)}/frame`, {
    method: "POST",
    body: data,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

/**
 * Read-only resolver check: the match plus the caller's relationship to it
 * (owned / wishlisted / notOwned). Never touches inventory or the session.
 */
export function checkCapture(captureId: string): Promise<CaptureCheckResponse> {
  return apiRequest<CaptureCheckResponse>(`/capture/${encodeURIComponent(captureId)}/check`, {
    method: "POST",
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

/** Finalize: resolves and, when matched, adds the polish to the collection. */
export function finalizeCapture(captureId: string): Promise<CaptureFinalizeResponse> {
  return collectionWrite(
    apiRequest<CaptureFinalizeResponse>(`/capture/${encodeURIComponent(captureId)}/finalize`, {
      method: "POST",
      timeoutMs: UPLOAD_TIMEOUT_MS,
    }),
    { wrote: (res) => res.status === "matched" },
  );
}

/** The user moved on from this scan; an add or wishlist the server already recorded is kept. */
export function dismissCapture(captureId: string): Promise<CaptureDismissResponse> {
  return apiRequest<CaptureDismissResponse>(`/capture/${encodeURIComponent(captureId)}/dismiss`, { method: "POST" });
}

export function getCaptureStatus(captureId: string): Promise<CaptureStatusResponse> {
  return apiRequest<CaptureStatusResponse>(`/capture/${encodeURIComponent(captureId)}/status`);
}

export function answerCaptureQuestion(captureId: string, data: CaptureAnswerRequest): Promise<CaptureAnswerResponse> {
  return apiRequest<CaptureAnswerResponse>(`/capture/${encodeURIComponent(captureId)}/answer`, {
    method: "POST",
    body: data,
  });
}

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown, fallback = "Something went wrong."): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

// ── Private photos (#270 nail photo, #327 mani photo) ───────────────────────
// Responses carry owner-scoped `v3` image URLs; render them with `PrivateImage` (fetched with
// the bearer token, kept in memory only).

function nailPhotoPath(inventoryItemId: string | number): string {
  return `/inventory/${encodeURIComponent(String(inventoryItemId))}/nail-photo`;
}

/** `{ photo: null }` when the item has no photo; 404 (ApiError) when it isn't the caller's item. */
export function getNailPhoto(inventoryItemId: string | number): Promise<NailPhotoResponse> {
  return apiRequest<NailPhotoResponse>(nailPhotoPath(inventoryItemId));
}

/** Upload or replace the nail photo. `image` is a base64 JPEG data URL (`prepareJpeg`). */
export function uploadNailPhoto(inventoryItemId: string | number, image: string): Promise<NailPhotoResponse> {
  return apiRequest<NailPhotoResponse>(nailPhotoPath(inventoryItemId), {
    method: "PUT",
    body: { image } satisfies NailPhotoUploadRequest,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

/** Delete the nail photo (idempotent; 204). */
export function deleteNailPhoto(inventoryItemId: string | number): Promise<void> {
  return apiRequest<void>(nailPhotoPath(inventoryItemId), { method: "DELETE" });
}

/** Attach a photo to a saved manicure (`PUT /api/manicures/{id}/photo`; the manicure must exist first). */
export function uploadManicurePhoto(manicureId: string | number, image: string): Promise<ManicurePhotoResponse> {
  return collectionWrite(
    apiRequest<ManicurePhotoResponse>(`/manicures/${encodeURIComponent(String(manicureId))}/photo`, {
      method: "PUT",
      body: { image } satisfies NailPhotoUploadRequest,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    }),
    { manis: true },
  );
}

// ── Color search (#384) ─────────────────────────────────────────────────────

/**
 * Color polishes only (`?category=color`, D23) for the Search tab's By color mode, optionally
 * in some color families (`?family=`) and inventory statuses. Catalog rows come back with the
 * caller's status, like `listPolishes`. `nearHex` ranks on the server by OKLAB distance to the
 * nearest of those colors (nearest first, `colorDistance` on each row).
 */
export function listColorPolishes(
  filters: Pick<PolishFilters, "families" | "status" | "nearHex" | "page" | "pageSize"> = {},
): Promise<PolishListResponse> {
  return apiRequest<PolishListResponse>(
    `/polishes${query({
      category: "color",
      family: filters.families?.length ? filters.families.join(",") : undefined,
      status: filters.status?.length ? filters.status.join(",") : undefined,
      nearHex: filters.nearHex?.length ? filters.nearHex.map((hex) => hex.replace(/^#/, "")).join(",") : undefined,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );
}

/** Every owned color polish, optionally in some families (walks the pages, like `listAllPolishes`). */
export async function listOwnedColorPolishes(families: ColorFamily[] = []): Promise<Polish[]> {
  const pageSize = 250;
  const first = await listColorPolishes({ status: ["owned"], families, page: 1, pageSize });
  const pages = Math.ceil(first.total / pageSize);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      listColorPolishes({ status: ["owned"], families, page: i + 2, pageSize }),
    ),
  );
  return [...first.polishes, ...rest.flatMap((page) => page.polishes)];
}

// ── Insights and export (#271, #264) ────────────────────────────────────────

/** The caller's collection stats (`GET /api/stats/collection`, cached server-side ≤ 60s). */
export function getCollectionStats(): Promise<CollectionStatsResponse> {
  return apiRequest<CollectionStatsResponse>("/stats/collection");
}

/** A downloaded collection export: the file body and the server's `Content-Disposition`. */
export interface DownloadedCollectionExport {
  text: string;
  contentDisposition: string | null;
}

/**
 * `GET /api/polishes/export` as text, with the same bearer handling and errors as `apiRequest`
 * (the body is CSV or JSON, not an API JSON payload). Never log `text`: it is the user's data.
 */
export async function downloadCollectionExport(
  format: CollectionExportFormat,
  status: readonly PolishStatus[] = [],
): Promise<DownloadedCollectionExport> {
  let authorization: string | null;
  try {
    authorization = await getAuthorizationHeader();
  } catch {
    throw new ApiError(0, "Couldn't renew your sign-in. Check your connection and try again.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${collectionExportPath(format, status)}`, {
      headers: { Accept: format === "csv" ? "text/csv" : "application/json", ...(authorization ? { Authorization: authorization } : {}) },
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new ApiError(
      0,
      aborted ? "The export timed out. Check your connection and try again." : UNREACHABLE,
    );
  }
  try {
    if (response.status === 401 && authorization) notifySessionExpired();
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new ApiError(response.status, body?.error || body?.message || `Export failed (${response.status})`, body);
    }
    return { text: await response.text(), contentDisposition: response.headers.get("Content-Disposition") };
  } finally {
    clearTimeout(timer);
  }
}

// ── CSV import (#263, #109) ─────────────────────────────────────────────────

/** Large sheets are matched in one request; give it room (matching is batched server side). */
const IMPORT_TIMEOUT_MS = 120_000;

export function createPolishImport(data: PolishImportCreateRequest): Promise<PolishImportSession> {
  return apiRequest<PolishImportSession>("/polish-imports", { method: "POST", body: data, timeoutMs: IMPORT_TIMEOUT_MS });
}

/** Save review decisions without committing. */
export function savePolishImportDecisions(id: string, decisions: PolishImportDecision[]): Promise<PolishImportSession> {
  return apiRequest<PolishImportSession>(`/polish-imports/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { decisions },
    timeoutMs: IMPORT_TIMEOUT_MS,
  });
}

export function commitPolishImport(id: string, decisions: PolishImportDecision[]): Promise<PolishImportCommitResponse> {
  return collectionWrite(
    apiRequest<PolishImportCommitResponse>(`/polish-imports/${encodeURIComponent(id)}/commit`, {
      method: "POST",
      body: { decisions },
      timeoutMs: IMPORT_TIMEOUT_MS,
    }),
  );
}

export function deletePolishImport(id: string): Promise<void> {
  return apiRequest<void>(`/polish-imports/${encodeURIComponent(id)}`, { method: "DELETE" });
}
