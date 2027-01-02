import type {
  BarcodeCandidateRequest,
  BarcodeCandidatesResponse,
  BarcodeConflictsResponse,
  BarcodeCoverageResponse,
  BarcodeLookupResponse,
  BarcodeMoveRequest,
  BarcodeRetireRequest,
  CatalogMatchAnswerRequest,
  CatalogMatchAnswerResponse,
  CatalogMatchResponse,
  AccountProfile,
  SavedLook,
  SavedLookInput,
  SavedLookListResponse,
  SavedLookRenameRequest,
  BulkIngestionRequest,
  BulkIngestionResponse,
  ConnectorProtocol,
  CaptureAnswerRequest,
  CaptureAnswerResponse,
  CaptureAutoAddRequest,
  CaptureAutoAddResponse,
  CaptureAutoAddUndoResponse,
  CaptureCheckResponse,
  CaptureTakeBackResponse,
  CaptureDismissResponse,
  CaptureFinalizeRequest,
  CaptureFinalizeResponse,
  CaptureFrameRequest,
  CaptureFrameResponse,
  CaptureFrameType,
  BottleEvalFrameAddResponse,
  BottleEvalFrameRequest,
  BottleEvalSampleListResponse,
  BottleEvalSampleRequest,
  BottleEvalSampleResponse,
  IngestionJobListResponse,
  IngestionJobRunRequest,
  IngestionJobRunResponse,
  CaptureStartRequest,
  CaptureStartResponse,
  CaptureStatusResponse,
  AdminJobsListResponse,
  AdminUserDeleteRequest,
  AdminUserDeleteResponse,
  AdminUserDetailResponse,
  AdminUserListQuery,
  AdminUserListResponse,
  AdminUserMergeRequest,
  AdminUserMergeResponse,
  AdminInvitationListResponse,
  AdminInviteResponse,
  AdminSourceListResponse,
  RuntimeSettingsResponse,
  AdminSourceDetailResponse,
  AdminSourcePermissionRequest,
  AdminSourceEnabledRequest,
  AdminBrandListResponse,
  AdminBrandCreateRequest,
  AdminBrandCreateResponse,
  AdminBrandProfileRequest,
  AdminUserUpdateRequest,
  ShadeReviewActionResponse,
  ShadeReviewApproveRequest,
  ShadeReviewCandidatesResponse,
  ShadeReviewListResponse,
  ShadeReviewMergeRequest,
  ShadeReviewMergeResponse,
  ShadeReviewQueueState,
  ShadeReviewRejectRequest,
  ProductCategory,
  ProductCategoryBackfillReport,
  ProductCategoryBackfillRequest,
  ShadeProductCategoryListResponse,
  ShadeProductCategoryUpdateResponse,
  ShadeFinishesUpdateResponse,
  ShadeSourceProductsResponse,
  Polish,
  PolishCreateRequest,
  PolishCreateResponse,
  PolishDeleteRequest,
  PolishDeleteResponse,
  PolishUpdateRequest,
  PolishIdsResponse,
  PolishListResponse,
  PolishFilters,
  GapSquaresResponse,
  NearestColorsResponse,
  PolishImageMatchRequest,
  PolishImageMatchResponse,
  PolishImportCreateRequest,
  PolishImportDecision,
  PolishImportSession,
  PolishImportCommitResponse,
  PolishDupesBatchRequest,
  PolishDupesBatchResponse,
  PolishDupesResponse,
  CatalogSearchResponse,
  ColorFamily,
  CatalogShadeDetail,
  PolishFinish,
  FinishType,
  FinishNormalization,
  FinishNormalizationCreateRequest,
  FinishNormalizationListResponse,
  FinishNormalizationUpdateRequest,
  FinishTypeCreateRequest,
  FinishTypeUpdateRequest,
  FinishTypeUpdateResponse,
  FinishTypeListResponse,
  ReferenceHarmonyType,
  HarmonyTypeCreateRequest,
  HarmonyTypeUpdateRequest,
  HarmonyTypeListResponse,
  IngestionJob,
  HexLabelDeleteResponse,
  HexLabelPromoteResponse,
  HexLabelQueueFilters,
  HexLabelQueueItem,
  HexLabelQueueResponse,
  HexLabelRequest,
  HexLabelSaveResponse,
  ShadeExtraColor,
  ThermalCheckRequest,
  ThermalColorsResponse,
  ThermalLabelListResponse,
  ThermalLabelState,
  Manicure,
  ManicureCreateRequest,
  ManicureDeleteResponse,
  ManicureFilters,
  ManicureListResponse,
  ManicureMutationResponse,
  ManicurePhotoResponse,
  ManicureUpdateRequest,
  PublicShareRequest,
  PublicWishlistResponse,
  LookShareCreateRequest,
  LookTrendsResponse,
  TrendSet,
  LookShareListResponse,
  LookShareStatus,
  PublicLookResponse,
  WishlistShareEnableRequest,
  WishlistShareStatus,
  CollectionExportFormat,
  CollectionStatsResponse,
  HeldPolishResponse,
} from "swatchwatch-shared";
import { heldPolishQuery } from "swatchwatch-shared";
import { noticeNoAccount } from "./account-gate";
import {
  WISHLIST_SHARE_FEATURE_DISABLED_CODE,
  type AdminFeatureFlag,
  type AdminFeatureFlagListResponse,
  type AdminFeatureFlagUpdateRequest,
  type FeatureFlagsResponse,
  type UserFeatureName,
} from "swatchwatch-shared";
import {
  ACCOUNT_DELETE_CONFIRMATION,
  ACCOUNT_DELETE_IDENTITY_NOTE,
  isNoAccountError,
  type DeleteAccountRequest,
  type DeleteAccountResponse,
} from "swatchwatch-shared";

import type { NailPhotoResponse } from "swatchwatch-shared";

import { getFreshAccessToken, isAuthOffline } from "./auth-token";
import type { AccessTokenOptions } from "./token-renewal";
import { accountProfileStore } from "./account-profile-store";
import {
  fetchCollectionExport,
  type CollectionExportOptions,
  type DownloadedCollectionExport,
} from "./collection-export";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:7071/api";
const MAX_CAPTURE_FRAME_BYTES = 5 * 1024 * 1024;
const LIST_ALL_POLISHES_PAGE_SIZE = 250;
const listPolishesInFlight = new Map<string, Promise<PolishListResponse>>();

export class ApiError extends Error {
  /**
   * @param status HTTP status code.
   * @param message Server-provided `error`/`message` text (shown to users as-is).
   * @param body Parsed JSON error body, when the server sent one (e.g. `FinishTypeInUseResponse`).
   */
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

export async function getAuthHeaders(
  options?: { admin?: boolean } & AccessTokenOptions
): Promise<Record<string, string>> {
  if (process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true") {
    const devUserId = options?.admin
      ? process.env.NEXT_PUBLIC_AUTH_DEV_ADMIN_USER_ID || "2"
      : "1";
    return { Authorization: `Bearer dev:${devUserId}` };
  }

  const token = await getFreshAccessToken({ interactive: options?.interactive });
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  // The token could not be renewed because the sign-in host is unreachable. Sent without one, the
  // call would come back as a refused sign-in; this is a lost connection, so fail as `fetch` does.
  if (isAuthOffline()) throw new TypeError("Failed to fetch");

  return {};
}

/** Rejects once `signal` aborts: renewing the token can hang before any request is sent (#936). */
async function getAuthHeadersWithin(signal: AbortSignal, options?: { admin?: boolean }): Promise<Record<string, string>> {
  const timedOut = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  return Promise.race([getAuthHeaders(options), timedOut]);
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    const failure = new ApiError(response.status, error.error || error.message || "Request failed", error);
    noticeNoAccount(failure);
    throw failure;
  }
  return response.json();
}

/**
 * The first call after a sign-in often starts the server: that takes 12 s at the 95th percentile on
 * dev, 20.5 s at worst in 30 days. Giving up sooner tells a first-timer to check their connection (#746).
 */
const ACCOUNT_TIMEOUT_MS = 30_000;

/** `GET` / `POST` / `PATCH /api/account`. Use `getAccountProfile`, or `startAccount` and `saveAccount` (`account-api.ts`). */
export async function accountRequest(init: { method?: "POST" | "PATCH"; body?: string }): Promise<AccountProfile> {
  const signal = AbortSignal.timeout(ACCOUNT_TIMEOUT_MS);
  const headers = await getAuthHeadersWithin(signal);
  // No token could be renewed (the sign-in host is unreachable): sending the request anyway would
  // come back as a refused account.
  if (!headers.Authorization) throw new Error("No access token");
  if (init.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API_BASE_URL}/account`, {
    ...init,
    headers,
    signal,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = new ApiError(response.status, body?.error ?? "Request failed", body ?? undefined);
    // Not for the read: it is the account check itself, which would then restart for ever.
    if (init.method === "PATCH") noticeNoAccount(failure);
    throw failure;
  }
  if (typeof body?.userId !== "number") throw new ApiError(502, "Unexpected answer from the server");
  return body as AccountProfile;
}

let accountProfileInFlight: Promise<AccountProfile> | null = null;

/**
 * The signed-in user's profile. Callers that ask while a request is under way share it: on a page
 * load the account check, telemetry and the page all ask at once (#879).
 */
export function getAccountProfile(): Promise<AccountProfile> {
  accountProfileInFlight ??= accountRequest({}).finally(() => {
    accountProfileInFlight = null;
  });
  return accountProfileInFlight;
}

/**
 * The caller's internal user id, or null when it cannot be resolved. Used to tag browser telemetry
 * (never the email) and to key per-user browser storage. Comes from the account profile the
 * account check loads anyway, so it normally costs no request of its own (#879). `admin: true`
 * resolves the admin identity instead (only differs under dev bypass, where admin calls use a
 * separate dev user), via `POST /api/auth/validate`.
 */
export async function getCurrentUserId(options?: { admin?: boolean }): Promise<number | null> {
  if (!options?.admin) {
    const profile = accountProfileStore.get() ?? (await getAccountProfile().catch(() => null));
    return profile?.userId ?? null;
  }
  const headers = await getAuthHeaders(options);
  if (!headers.Authorization) return null;

  const response = await fetch(`${API_BASE_URL}/auth/validate`, { method: "POST", headers });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { valid?: boolean; userId?: unknown } | null;
  return body?.valid && typeof body.userId === "number" ? body.userId : null;
}

/**
 * The delete dialog cannot be closed while this runs, so it may not wait for ever (#936). Longer than
 * a cold start; past it the page says that it could not confirm the delete, and trying again is safe.
 */
const ACCOUNT_DELETE_TIMEOUT_MS = 60_000;

/**
 * `DELETE /api/account` (#539): permanently deletes the caller's SwatchWatch data and account row.
 * The sign-in identity is not deleted (the response `message` says so). Call only after the user
 * has confirmed twice; the body's confirmation value is what the API requires.
 */
export async function deleteAccount(): Promise<DeleteAccountResponse> {
  const body: DeleteAccountRequest = { confirm: ACCOUNT_DELETE_CONFIRMATION };
  const signal = AbortSignal.timeout(ACCOUNT_DELETE_TIMEOUT_MS);
  const authHeaders = await getAuthHeadersWithin(signal);
  const response = await fetch(`${API_BASE_URL}/account`, {
    method: "DELETE",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (response.status === 401) {
    const answer: unknown = await response.clone().json().catch(() => null);
    // An earlier try went through and only its answer was lost.
    if (isNoAccountError({ status: 401, body: answer })) {
      return { deleted: true, message: ACCOUNT_DELETE_IDENTITY_NOTE, mediaPending: 0 };
    }
  }
  return handleResponse<DeleteAccountResponse>(response);
}

/** The filters and the order of a list, as `GET /api/polishes` and `GET /api/polishes/ids` take them. */
function polishFilterParams(filters: PolishFilters | undefined): URLSearchParams {
  const params = new URLSearchParams();

  if (filters?.search) params.set("search", filters.search);
  if (filters?.brand) params.set("brand", filters.brand);
  if (filters?.finish) params.set("finish", filters.finish);
  if (filters?.finishes?.length) params.set("finishes", filters.finishes.join(","));
  if (filters?.scope && filters.scope !== "all") params.set("scope", filters.scope);
  if (filters?.availability && filters.availability !== "all") {
    params.set("availability", filters.availability);
  }
  if (filters?.status?.length) params.set("status", filters.status.join(","));
  if (filters?.untried) params.set("untried", "true");
  if (filters?.place) params.set("place", filters.place);
  if (filters?.tone) params.set("tone", filters.tone);
  if (filters?.gap) params.set("gap", filters.gap);
  if (filters?.families?.length) params.set("family", filters.families.join(","));
  if (filters?.categories?.length) params.set("category", filters.categories.join(","));
  if (filters?.tags?.length) params.set("tags", filters.tags.join(","));
  if (filters?.nearHex?.length) {
    params.set("nearHex", filters.nearHex.map((hex) => hex.replace(/^#/, "").toUpperCase()).join(","));
  }
  if (filters?.within) params.set("within", String(filters.within));
  if (filters?.sortBy) params.set("sortBy", filters.sortBy);
  if (filters?.sortOrder) params.set("sortOrder", filters.sortOrder);
  return params;
}

/**
 * The ids of everything these filters find, over all pages and in the list's order (#1134), and how many there
 * are. `limit`: no more than this many ids.
 */
export async function listPolishIds(
  filters: Omit<PolishFilters, "page" | "pageSize">,
  options: { limit?: number; signal?: AbortSignal } = {}
): Promise<PolishIdsResponse> {
  const params = polishFilterParams(filters);
  if (options.limit) params.set("limit", String(options.limit));
  const response = await fetch(`${API_BASE_URL}/polishes/ids?${params}`, { headers: await getAuthHeaders(), signal: options.signal });
  return handleResponse<PolishIdsResponse>(response);
}

/**
 * `options.signal` aborts the request; such a call is not shared with other callers of the
 * same URL (an abort must not cancel their request).
 */
export async function listPolishes(
  filters?: PolishFilters,
  options?: { signal?: AbortSignal } & AccessTokenOptions
): Promise<PolishListResponse> {
  const params = polishFilterParams(filters);
  if (filters?.page) params.set("page", String(filters.page));
  if (filters?.pageSize) params.set("pageSize", String(filters.pageSize));

  const qs = params.toString();
  const url = `${API_BASE_URL}/polishes${qs ? `?${qs}` : ""}`;
  if (options?.signal) {
    const response = await fetch(url, { headers: await getAuthHeaders({ interactive: options.interactive }), signal: options.signal });
    return handleResponse<PolishListResponse>(response);
  }
  const cacheKey = url;
  if (!listPolishesInFlight.has(cacheKey)) {
    listPolishesInFlight.set(
      cacheKey,
      (async () => {
        const response = await fetch(url, { headers: await getAuthHeaders() });
        return handleResponse<PolishListResponse>(response);
      })().finally(() => {
        listPolishesInFlight.delete(cacheKey);
      })
    );
  }
  return listPolishesInFlight.get(cacheKey) as Promise<PolishListResponse>;
}

/** How many polishes the user could add per square of the Gap Map (`GET /api/catalog/gap-squares`). */
export async function getGapSquares(options?: { signal?: AbortSignal }): Promise<GapSquaresResponse> {
  const response = await fetch(`${API_BASE_URL}/catalog/gap-squares`, {
    headers: await getAuthHeaders(),
    signal: options?.signal,
  });
  return handleResponse<GapSquaresResponse>(response);
}

/**
 * Per color, the nearest measured polish the user does not own (`GET /api/catalog/nearest-colors`,
 * at most `NEAREST_COLORS_MAX` colors).
 */
export async function getNearestColors(
  query: { hexes: readonly string[]; brand?: string; finish?: string },
  options?: { signal?: AbortSignal }
): Promise<NearestColorsResponse> {
  const params = new URLSearchParams({ hex: query.hexes.map((hex) => hex.replace(/^#/, "")).join(",") });
  if (query.brand) params.set("brand", query.brand);
  if (query.finish) params.set("finish", query.finish);
  const response = await fetch(`${API_BASE_URL}/catalog/nearest-colors?${params}`, {
    headers: await getAuthHeaders(),
    signal: options?.signal,
  });
  return handleResponse<NearestColorsResponse>(response);
}

/**
 * Fetch all polish rows for the current user by walking paginated API results.
 * The API currently returns paginated responses (default pageSize=50).
 */
export async function listAllPolishes(
  filters?: Omit<PolishFilters, "page" | "pageSize"> & { pageSize?: number }
): Promise<Polish[]> {
  const dedupeKey = JSON.stringify({
    ...(filters ?? {}),
    pageSize: filters?.pageSize ?? LIST_ALL_POLISHES_PAGE_SIZE,
  });

  if (!listAllPolishesInFlight.has(dedupeKey)) {
    listAllPolishesInFlight.set(
      dedupeKey,
      (async () => {
        const pageSize = Math.min(
          LIST_ALL_POLISHES_PAGE_SIZE,
          Math.max(1, filters?.pageSize ?? LIST_ALL_POLISHES_PAGE_SIZE)
        );
        const firstPage = await listPolishes({
          ...filters,
          page: 1,
          pageSize,
        });

        const totalPages = Math.ceil(firstPage.total / pageSize);
        const remainingPageRequests =
          totalPages > 1
            ? Array.from({ length: totalPages - 1 }, (_, idx) =>
                listPolishes({
                  ...filters,
                  page: idx + 2,
                  pageSize,
                })
              )
            : [];
        const remainingPages = await Promise.all(remainingPageRequests);
        const allPolishes = [
          ...firstPage.polishes,
          ...remainingPages.flatMap((page) => page.polishes),
        ];

        // Defensive de-dupe by inventory item id in case of overlapping pages.
        return Array.from(
          new Map(allPolishes.map((polish) => [polish.id, polish])).values()
        );
      })().finally(() => {
        listAllPolishesInFlight.delete(dedupeKey);
      })
    );
  }

  return listAllPolishesInFlight.get(dedupeKey) as Promise<Polish[]>;
}

const listAllPolishesInFlight = new Map<string, Promise<Polish[]>>();

export async function getPolish(id: string | number): Promise<Polish> {
  const response = await fetch(`${API_BASE_URL}/polishes/${id}`, {
    headers: await getAuthHeaders(),
  });
  return handleResponse<Polish>(response);
}

/** A catalog polish that may be the one being typed into the manual add form. */
export type CatalogSuggestion = Pick<Polish, "id" | "brand" | "name" | "finish" | "finishes" | "collection"> & {
  /** The whole polish with the caller's own status, when the search returned it. */
  polish?: Polish;
};

export interface CatalogSuggestions {
  suggestions: CatalogSuggestion[];
  /** Polishes that match, the ones not listed here included. */
  total: number;
  /** Nothing has all the typed words: these are the closest spellings of the name. */
  similar: boolean;
}

const SUGGESTION_LIMIT = 6;

/**
 * Catalog polishes for what is typed into Brand and Name, in the API's own order: every word must
 * match (`GET /polishes?search=`), else the closest spellings of the name (`GET /catalog/search`).
 * `scope: "catalog"` leaves out the caller's private polishes and accessories in the query itself, so
 * neither the first page nor the total counts them. Nobody asked for this request, so it never sends
 * anyone to the sign-in, away from what they are typing (`interactive: false`).
 */
export async function suggestCatalogPolishes(
  typed: { brand: string; name: string },
  signal: AbortSignal
): Promise<CatalogSuggestions> {
  const found = await listPolishes(
    { search: `${typed.brand} ${typed.name}`.trim(), scope: "catalog", sortBy: "name", sortOrder: "asc", pageSize: SUGGESTION_LIMIT },
    { signal, interactive: false }
  );
  if (found.polishes.length > 0) {
    return { suggestions: found.polishes.map((polish) => ({ ...polish, polish })), total: found.total, similar: false };
  }
  const params = new URLSearchParams({ q: typed.name, limit: String(SUGGESTION_LIMIT) });
  const response = await fetch(`${API_BASE_URL}/catalog/search?${params}`, { signal });
  const { results } = await handleResponse<CatalogSearchResponse>(response);
  return {
    suggestions: results.map(({ shadeId, brand, name, finish, finishes, collection }) => ({
      id: shadeId, brand, name, finish, finishes, collection,
    })),
    total: results.length,
    similar: true,
  };
}

export async function createPolish(data: PolishCreateRequest): Promise<PolishCreateResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<PolishCreateResponse>(response);
}

export async function updatePolish(id: string | number, data: PolishUpdateRequest): Promise<Polish> {
  const response = await fetch(`${API_BASE_URL}/polishes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<Polish>(response);
}

/**
 * Takes a polish off the user's list. `offWishlist`: only the ♡ goes; a polish that was somewhere before is
 * back there, and the answer's `polish` says where. Else a row with the user's own details is deleted only
 * when they were asked (`confirmed`), and only while it is as `expected`.
 */
export async function deletePolish(id: string | number, request: PolishDeleteRequest = {}): Promise<PolishDeleteResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes/${id}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(request),
  });
  return handleResponse<PolishDeleteResponse>(response);
}

/** The mani form cannot be closed while it saves, so no request of it may wait for ever. */
const MANI_REQUEST_TIMEOUT_MS = 30_000;
/** A photo is up to a few MB, which takes a while on a slow connection. */
const MANI_PHOTO_TIMEOUT_MS = 90_000;

async function maniRequest(path: string, init: RequestInit = {}, timeoutMs = MANI_REQUEST_TIMEOUT_MS): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  const headers = await getAuthHeadersWithin(signal);
  if (init.body) headers["Content-Type"] = "application/json";
  return fetch(`${API_BASE_URL}/manicures${path}`, { ...init, headers, signal });
}

/** List the caller's manicures (`GET /api/manicures`), newest first. */
export async function listManicures(filters?: ManicureFilters): Promise<ManicureListResponse> {
  const params = new URLSearchParams();
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  if (filters?.shadeId !== undefined) params.set("shadeId", String(filters.shadeId));
  if (filters?.page) params.set("page", String(filters.page));
  if (filters?.pageSize) params.set("pageSize", String(filters.pageSize));
  const qs = params.toString();
  return handleResponse<ManicureListResponse>(await maniRequest(qs ? `?${qs}` : ""));
}

export async function getManicure(id: string | number): Promise<Manicure> {
  return handleResponse<Manicure>(await maniRequest(`/${id}`));
}

/**
 * Log a manicure; the response carries the recomputed wear stats of its polishes. Send the same
 * `clientRequestId` with every attempt at one mani: a repeat answers with the first (`alreadyLogged`).
 */
export async function createManicure(data: ManicureCreateRequest): Promise<ManicureMutationResponse> {
  const response = await maniRequest("", { method: "POST", body: JSON.stringify(data) });
  return handleResponse<ManicureMutationResponse>(response);
}

export async function updateManicure(
  id: string | number,
  data: ManicureUpdateRequest
): Promise<ManicureMutationResponse> {
  const response = await maniRequest(`/${id}`, { method: "PATCH", body: JSON.stringify(data) });
  return handleResponse<ManicureMutationResponse>(response);
}

export async function deleteManicure(id: string | number): Promise<ManicureDeleteResponse> {
  return handleResponse<ManicureDeleteResponse>(await maniRequest(`/${id}`, { method: "DELETE" }));
}

function manicurePhotoPath(manicureId: string | number): string {
  return `/${encodeURIComponent(String(manicureId))}/photo`;
}

/**
 * Upload or replace a manicure's photo (#327). `image` is a base64 data URL (see
 * `prepareNailPhotoUpload`); the server re-encodes it and strips all metadata before storing it.
 */
export async function uploadManicurePhoto(manicureId: string | number, image: string): Promise<ManicurePhotoResponse> {
  const init = { method: "PUT", body: JSON.stringify({ image }) };
  const response = await maniRequest(manicurePhotoPath(manicureId), init, MANI_PHOTO_TIMEOUT_MS);
  return handleResponse<ManicurePhotoResponse>(response);
}

/** Remove a manicure's photo (idempotent; 204). A photo uploaded for this mani is deleted. */
export async function deleteManicurePhoto(manicureId: string | number): Promise<void> {
  const response = await maniRequest(manicurePhotoPath(manicureId), { method: "DELETE" });
  if (!response.ok) {
    await handleResponse<unknown>(response);
  }
}

/** The caller's saved looks, newest first (`GET /api/looks`). */
export async function listSavedLooks(): Promise<SavedLook[]> {
  const response = await fetch(`${API_BASE_URL}/looks`, { headers: await getAuthHeaders() });
  return (await handleResponse<SavedLookListResponse>(response)).looks;
}

/**
 * Save (or re-save) a look (`POST /api/looks`). When the account is full the API answers 409
 * (`SavedLooksFullResponse`) unless `replace` names the look to remove for it; `endShare` agrees to
 * end that look's share link.
 */
export async function saveLookToServer(
  look: SavedLookInput,
  options?: { replace?: string; endShare?: boolean }
): Promise<SavedLook> {
  const params = new URLSearchParams();
  if (options?.replace) params.set("replace", options.replace);
  if (options?.endShare) params.set("endShare", "1");
  const qs = params.toString();
  const response = await fetch(`${API_BASE_URL}/looks${qs ? `?${qs}` : ""}`, {
    method: "POST",
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify({ id: look.id, templateId: look.templateId, name: look.name, vibe: look.vibe, steps: look.steps }),
  });
  return handleResponse<SavedLook>(response);
}

/** Trend sets computed from the catalog's new arrivals, for the caller (`GET /api/looks/trends`, #999). */
export async function getComputedTrendSets(options?: { admin?: boolean }): Promise<TrendSet[]> {
  const response = await fetch(`${API_BASE_URL}/looks/trends`, { headers: await getAuthHeaders(options) });
  return (await handleResponse<LookTrendsResponse>(response)).sets;
}

/** Name a saved look (`PATCH /api/looks`); answers with the look as it is now. */
export async function renameSavedLook(id: string, name: string): Promise<SavedLook> {
  const body: SavedLookRenameRequest = { id, name };
  const response = await fetch(`${API_BASE_URL}/looks`, {
    method: "PATCH",
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleResponse<SavedLook>(response);
}

/** Delete a saved look by its look key (`DELETE /api/looks?key=`). A 404 (already gone) resolves. */
export async function deleteSavedLook(key: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/looks?${new URLSearchParams({ key })}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
  if (!response.ok && response.status !== 404) await handleResponse<unknown>(response);
}

let collectionStatsInFlight: Promise<CollectionStatsResponse> | null = null;

/**
 * The caller's dashboard aggregates (`GET /api/stats/collection`, cached server-side ≤60s and dropped
 * on every write). Callers that ask while a request is in flight (the dashboard's wishlist card and
 * its stats) share it; the next call after it settles fetches again.
 */
export function getCollectionStats(): Promise<CollectionStatsResponse> {
  if (collectionStatsInFlight) return collectionStatsInFlight;
  const request = (async () => {
    const response = await fetch(`${API_BASE_URL}/stats/collection`, { headers: await getAuthHeaders() });
    return handleResponse<CollectionStatsResponse>(response);
  })().finally(() => {
    if (collectionStatsInFlight === request) collectionStatsInFlight = null;
  });
  collectionStatsInFlight = request;
  return request;
}

/** After a write: the next `getCollectionStats` asks again instead of sharing an answer from before it. */
export function forgetCollectionStatsInFlight(): void {
  collectionStatsInFlight = null;
}

/**
 * Download the caller's collection (`GET /api/polishes/export`) as CSV or JSON through the
 * authenticated API. Save the result with `saveBlobAsFile` from `@/lib/collection-export`.
 */
export async function exportCollection(
  format: CollectionExportFormat,
  options?: CollectionExportOptions
): Promise<DownloadedCollectionExport> {
  return fetchCollectionExport(
    format,
    { fetch: (input, init) => fetch(input, init), apiBaseUrl: API_BASE_URL, getAuthHeaders: () => getAuthHeaders() },
    options
  );
}

/**
 * Response payload for `POST /api/polishes/{id}/recalc-hex`.
 * All fields are optional because error/edge-case responses can omit values.
 * Consumers should handle both `undefined` (field absent) and `null` (explicitly unknown/not detected).
 */
export interface RecalcPolishHexResponse {
  /** Human-readable status text from the API; present on most success responses. */
  message?: string;
  /** Shade id as a string when the API resolves a target shade. */
  shadeId?: string;
  /** Canonical shade name when the API resolves a target shade. */
  shadeName?: string;
  /** Previously stored detected hex (`#RRGGBB`) or `null` if no prior detected value existed. */
  previousHex?: string | null;
  /** Newly detected hex (`#RRGGBB`) or `null` when image analysis cannot produce one. */
  detectedHex?: string | null;
  /** Detection confidence in the inclusive range 0..1, or `null` when not provided/applicable. */
  confidence?: number | null;
  /** Suggested canonical polish finishes, or `null` when no finishes are available. */
  finishes?: PolishFinish[] | null;
}

export async function recalcPolishHex(id: string | number): Promise<RecalcPolishHexResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes/${id}/recalc-hex`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
  });
  return handleResponse<RecalcPolishHexResponse>(response);
}

/**
 * Match the caller's owned polishes against the dominant colors of a photo.
 * `imageDataUrl` must be a base64 `data:image/...` URL; downscale it first
 * (see `downscaleImageFile`) to keep the payload small. The server never
 * stores the image.
 */
export async function matchPolishesToImage(
  imageDataUrl: string,
  options?: Omit<PolishImageMatchRequest, "image">
): Promise<PolishImageMatchResponse> {
  const body: PolishImageMatchRequest = { image: imageDataUrl, ...options };
  const response = await fetch(`${API_BASE_URL}/polishes/match-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(body),
  });
  return handleResponse<PolishImageMatchResponse>(response);
}

/**
 * Dupe finder (#265): the caller's owned shades that are likely dupes of shade `id`, graded
 * HIGH/MEDIUM with the match-image thresholds and the finish rule (see `color/dupes.ts` in
 * swatchwatch-shared). `limit` caps `dupes` (1–20, default 5); `dupeCount` is never capped.
 */
export async function getHeldPolish(add: Parameters<typeof heldPolishQuery>[0]): Promise<HeldPolishResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes-held?${heldPolishQuery(add)}`, {
    headers: await getAuthHeaders(),
  });
  return handleResponse<HeldPolishResponse>(response);
}

export async function getPolishDupes(
  id: string | number,
  options?: { limit?: number }
): Promise<PolishDupesResponse> {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  const qs = params.toString();
  const response = await fetch(`${API_BASE_URL}/polishes/${id}/dupes${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders(),
  });
  return handleResponse<PolishDupesResponse>(response);
}

/**
 * Best owned dupe per shade for list hints, one request for up to
 * `DUPE_LIMITS.batchMaxShadeIds` ids. Prefer `fetchDupeHints` (lib/dupes.ts), which chunks
 * longer lists.
 */
export async function getPolishDupeHints(
  shadeIds: PolishDupesBatchRequest["shadeIds"]
): Promise<PolishDupesBatchResponse> {
  const body: PolishDupesBatchRequest = { shadeIds };
  const response = await fetch(`${API_BASE_URL}/polishes/dupes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(body),
  });
  return handleResponse<PolishDupesBatchResponse>(response);
}

/** Upload a CSV for import (`POST /api/polish-imports`): parses, fuzzy-matches, and opens a review session. */
export async function createPolishImport(data: PolishImportCreateRequest): Promise<PolishImportSession> {
  const response = await fetch(`${API_BASE_URL}/polish-imports`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<PolishImportSession>(response);
}

export async function getPolishImport(id: string): Promise<PolishImportSession> {
  const response = await fetch(`${API_BASE_URL}/polish-imports/${encodeURIComponent(id)}`, {
    headers: await getAuthHeaders(),
  });
  return handleResponse<PolishImportSession>(response);
}

/** Save review decisions without committing (`PATCH /api/polish-imports/{id}`). */
export async function savePolishImportDecisions(
  id: string,
  decisions: PolishImportDecision[]
): Promise<PolishImportSession> {
  const response = await fetch(`${API_BASE_URL}/polish-imports/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ decisions }),
  });
  return handleResponse<PolishImportSession>(response);
}

/** Apply decisions and upsert the inventory rows (`POST /api/polish-imports/{id}/commit`). */
export async function commitPolishImport(
  id: string,
  decisions: PolishImportDecision[]
): Promise<PolishImportCommitResponse> {
  const response = await fetch(`${API_BASE_URL}/polish-imports/${encodeURIComponent(id)}/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ decisions }),
  });
  return handleResponse<PolishImportCommitResponse>(response);
}

export async function deletePolishImport(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/polish-imports/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
  await handleResponse<unknown>(response);
}

export async function searchCatalog(
  q: string,
  limit?: number,
  options?: { families?: ColorFamily[]; categories?: ProductCategory[] }
): Promise<CatalogSearchResponse> {
  const params = new URLSearchParams({ q });
  if (limit) params.set("limit", String(limit));
  if (options?.families?.length) params.set("family", options.families.join(","));
  if (options?.categories?.length) params.set("category", options.categories.join(","));

  const response = await fetch(`${API_BASE_URL}/catalog/search?${params}`);
  return handleResponse<CatalogSearchResponse>(response);
}

export async function getShade(id: string | number): Promise<CatalogShadeDetail> {
  const response = await fetch(`${API_BASE_URL}/catalog/shade/${id}`);
  return handleResponse<CatalogShadeDetail>(response);
}

export async function listIngestionJobs(params?: {
  limit?: number;
  source?: string;
}): Promise<IngestionJobListResponse> {
  const searchParams = new URLSearchParams();

  if (params?.limit) searchParams.set("limit", String(params.limit));
  if (params?.source) searchParams.set("source", params.source);

  const qs = searchParams.toString();
  const response = await fetch(`${API_BASE_URL}/ingestion/jobs${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });

  return handleResponse<IngestionJobListResponse>(response);
}

export async function runIngestionJob(
  data: IngestionJobRunRequest
): Promise<IngestionJobRunResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<IngestionJobRunResponse>(response);
}

/**
 * Call the admin-only POST /ingestion/bulk endpoint.
 *
 * Accepts a BulkIngestionRequest and returns a Promise that resolves to a
 * BulkIngestionResponse containing the queued jobs. Adds admin auth headers
 * with getAuthHeaders() and parses the response with handleResponse().
 */
export async function runBulkIngestion(
  data: BulkIngestionRequest
): Promise<BulkIngestionResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<BulkIngestionResponse>(response);
}

export async function getIngestionJob(id: string | number): Promise<IngestionJobRunResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/jobs/${id}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<IngestionJobRunResponse>(response);
}

export async function cancelIngestionJob(
  id: string | number,
  reason?: string
): Promise<IngestionJobRunResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/jobs/${id}/cancel`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify({ reason: reason || "Cancelled by admin" }),
  });
  return handleResponse<IngestionJobRunResponse>(response);
}

export interface DataSource {
  dataSourceId: number;
  name: string;
  baseUrl: string | null;
  protocol?: ConnectorProtocol;
  queueable?: boolean;
}

export interface ListDataSourcesResponse {
  sources: DataSource[];
}

export async function listDataSources(): Promise<ListDataSourcesResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/sources`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<ListDataSourcesResponse>(response);
}

export interface IngestionSettings {
  downloadImages: boolean;
  detectHex: boolean;
}

export interface GlobalSettingsResponse {
  settings: IngestionSettings;
}

export async function getGlobalSettings(): Promise<GlobalSettingsResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/settings`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<GlobalSettingsResponse>(response);
}

export async function updateGlobalSettings(settings: Partial<IngestionSettings>): Promise<GlobalSettingsResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(settings),
  });
  return handleResponse<GlobalSettingsResponse>(response);
}

export async function updateDataSourceSettings(
  dataSourceId: number,
  settings: Partial<IngestionSettings>
): Promise<{ success: boolean }> {
  const response = await fetch(`${API_BASE_URL}/ingestion/sources/${dataSourceId}/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(settings),
  });
  return handleResponse<{ success: boolean }>(response);
}

export async function startCapture(data?: CaptureStartRequest): Promise<CaptureStartResponse> {

  const response = await fetch(`${API_BASE_URL}/capture/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data || {}),
  });
  return handleResponse<CaptureStartResponse>(response);
}

export async function addCaptureFrame(
  captureId: string,
  data: CaptureFrameRequest
): Promise<CaptureFrameResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/frame`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<CaptureFrameResponse>(response);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }
      reject(new Error("Failed to read image file"));
    };
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
}

export async function addCaptureFrameFromFile(
  captureId: string,
  params: {
    frameType: CaptureFrameType;
    file: File;
    quality?: Record<string, unknown>;
  }
): Promise<CaptureFrameResponse> {
  const { frameType, file, quality } = params;

  if (!file.type.startsWith("image/")) {
    throw new ApiError(400, "Only image files are supported for capture frames");
  }
  if (file.size > MAX_CAPTURE_FRAME_BYTES) {
    throw new ApiError(400, `Image must be ${MAX_CAPTURE_FRAME_BYTES / (1024 * 1024)}MB or smaller`);
  }

  const imageBlobUrl = await fileToDataUrl(file);
  return addCaptureFrame(captureId, {
    frameType,
    imageBlobUrl,
    quality,
  });
}

export async function finalizeCapture(captureId: string, data: CaptureFinalizeRequest = {}): Promise<CaptureFinalizeResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/finalize`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<CaptureFinalizeResponse>(response);
}

/**
 * Read-only "do I own this?" for a capture session: the resolver's match plus the caller's
 * relationship to it. Adds nothing to the collection (finalize does).
 */
export async function checkCapture(captureId: string): Promise<CaptureCheckResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/check`, {
    method: "POST",
    headers: await getAuthHeaders(),
  });
  return handleResponse<CaptureCheckResponse>(response);
}

/**
 * The user moved on from this scan without saving it. `keepalive` lets the request finish while
 * the page goes away; an add or wishlist the server already recorded is kept.
 */
export async function dismissCapture(captureId: string): Promise<CaptureDismissResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/dismiss`, {
    method: "POST",
    headers: await getAuthHeaders(),
    keepalive: true,
  });
  return handleResponse<CaptureDismissResponse>(response);
}

/** Inventory mode (#533): adds the scan's polish without a tap, once per scan, and only one that is not on the list at all. */
export async function autoAddCapture(captureId: string, data: CaptureAutoAddRequest): Promise<CaptureAutoAddResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/auto-add`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<CaptureAutoAddResponse>(response);
}

/** Takes that add back; safe to repeat. */
export async function undoAutoAddCapture(captureId: string): Promise<CaptureAutoAddUndoResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/auto-add`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
  return handleResponse<CaptureAutoAddUndoResponse>(response);
}

/** Puts a polish back as it was before one save of the review pass (`saveId` of `updatePolish`), if that is what it still holds. */
export async function takeBackCaptureSave(captureId: string, saveId: string): Promise<CaptureTakeBackResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/take-back`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ saveId }),
  });
  return handleResponse<CaptureTakeBackResponse>(response);
}

export async function getCaptureStatus(captureId: string): Promise<CaptureStatusResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/status`, {
    headers: await getAuthHeaders(),
  });
  return handleResponse<CaptureStatusResponse>(response);
}

export async function answerCaptureQuestion(
  captureId: string,
  data: CaptureAnswerRequest
): Promise<CaptureAnswerResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<CaptureAnswerResponse>(response);
}

export interface QueueStatsResponse {
  queueName: string;
  messageCount: number;
  timestamp: string;
}

export interface QueuePurgeResponse {
  success: boolean;
  queueName: string;
  timestamp: string;
  error?: string;
  /** Jobs cancelled because their messages were removed. */
  cancelledJobs?: number;
}

export async function getQueueStats(): Promise<QueueStatsResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/queue/stats`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<QueueStatsResponse>(response);
}

export async function purgeQueue(): Promise<QueuePurgeResponse> {
  const response = await fetch(`${API_BASE_URL}/ingestion/queue/messages`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<QueuePurgeResponse>(response);
}

/** List admin ingestion jobs from `/api/reference-admin/jobs` (admin auth required). */
export async function listAdminJobs(params?: {
  page?: number;
  pageSize?: number;
  status?: IngestionJob["status"];
}): Promise<AdminJobsListResponse> {
  const searchParams = new URLSearchParams();
  if (typeof params?.page === "number") searchParams.set("page", String(params.page));
  if (typeof params?.pageSize === "number") searchParams.set("pageSize", String(params.pageSize));
  if (params?.status) searchParams.set("status", params.status);

  const qs = searchParams.toString();
  const response = await fetch(`${API_BASE_URL}/reference-admin/jobs${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });

  return handleResponse<AdminJobsListResponse>(response);
}

/** List finish reference rows from `/api/reference-admin/finishes` (admin auth required). */
export async function listFinishTypes(): Promise<FinishTypeListResponse> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finishes`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<FinishTypeListResponse>(response);
}

/** List public finish reference rows from `/api/reference/finishes` (no auth). */
export async function listReferenceFinishTypes(): Promise<FinishTypeListResponse> {
  const response = await fetch(`${API_BASE_URL}/reference/finishes`);
  return handleResponse<FinishTypeListResponse>(response);
}

/** Create a finish reference row via `POST /api/reference-admin/finishes` (admin auth required). */
export async function createFinishType(data: FinishTypeCreateRequest): Promise<FinishType> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finishes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<FinishType>(response);
}

/**
 * Update a finish reference row via `PUT /api/reference-admin/finishes/{id}` (admin auth required).
 * A `name` change renames the finish everywhere (shades, finish normalizations) and the response's
 * `rename` holds the counts. A name another finish type already has is refused with 409: the thrown
 * `ApiError` carries the server's message and the `FinishTypeNameTakenResponse` body.
 */
export async function updateFinishType(
  finishTypeId: number,
  data: FinishTypeUpdateRequest
): Promise<FinishTypeUpdateResponse> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finishes/${finishTypeId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<FinishTypeUpdateResponse>(response);
}

/**
 * Delete a finish reference row via `DELETE /api/reference-admin/finishes/{id}` (admin auth required).
 * A finish type still used by shades or finish normalizations is refused with 409: the thrown
 * `ApiError` carries the server's message (with the usage counts) and the `FinishTypeInUseResponse` body.
 */
export async function deleteFinishType(
  finishTypeId: number
): Promise<{ success?: boolean; message?: string }> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finishes/${finishTypeId}`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<{ success?: boolean; message?: string }>(response);
}

/** List harmony reference rows from `/api/reference-admin/harmonies` (admin auth required). */
export async function listHarmonyTypes(): Promise<HarmonyTypeListResponse> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/harmonies`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<HarmonyTypeListResponse>(response);
}

/** List public harmony reference rows from `/api/reference/harmonies` (no auth). */
export async function listReferenceHarmonyTypes(): Promise<HarmonyTypeListResponse> {
  const response = await fetch(`${API_BASE_URL}/reference/harmonies`);
  return handleResponse<HarmonyTypeListResponse>(response);
}

/** Create a harmony reference row via `POST /api/reference-admin/harmonies` (admin auth required). */
export async function createHarmonyType(data: HarmonyTypeCreateRequest): Promise<ReferenceHarmonyType> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/harmonies`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<ReferenceHarmonyType>(response);
}

/** Update a harmony reference row via `PUT /api/reference-admin/harmonies/{id}` (admin auth required). */
export async function updateHarmonyType(
  harmonyTypeId: number,
  data: HarmonyTypeUpdateRequest
): Promise<ReferenceHarmonyType> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/harmonies/${harmonyTypeId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<ReferenceHarmonyType>(response);
}

/** Delete a harmony reference row via `DELETE /api/reference-admin/harmonies/{id}` (admin auth required). */
export async function deleteHarmonyType(
  harmonyTypeId: number
): Promise<{ success?: boolean; message?: string }> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/harmonies/${harmonyTypeId}`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<{ success?: boolean; message?: string }>(response);
}

/** List finish normalization rows from `/api/reference-admin/finish-normalizations` (admin auth required). */
export async function listFinishNormalizations(): Promise<FinishNormalizationListResponse> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finish-normalizations`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<FinishNormalizationListResponse>(response);
}

/** Create a finish normalization row via `POST /api/reference-admin/finish-normalizations` (admin auth required). */
export async function createFinishNormalization(
  data: FinishNormalizationCreateRequest
): Promise<FinishNormalization> {
  const response = await fetch(`${API_BASE_URL}/reference-admin/finish-normalizations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<FinishNormalization>(response);
}

/** Update a finish normalization row via `PUT /api/reference-admin/finish-normalizations/{id}` (admin auth required). */
export async function updateFinishNormalization(
  finishNormalizationId: number,
  data: FinishNormalizationUpdateRequest
): Promise<FinishNormalization> {
  const response = await fetch(
    `${API_BASE_URL}/reference-admin/finish-normalizations/${finishNormalizationId}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
      body: JSON.stringify(data),
    }
  );
  return handleResponse<FinishNormalization>(response);
}

/** Delete a finish normalization row via `DELETE /api/reference-admin/finish-normalizations/{id}` (admin auth required). */
export async function deleteFinishNormalization(
  finishNormalizationId: number
): Promise<{ success?: boolean; message?: string }> {
  const response = await fetch(
    `${API_BASE_URL}/reference-admin/finish-normalizations/${finishNormalizationId}`,
    {
      method: "DELETE",
      headers: await getAuthHeaders({ admin: true }),
    }
  );
  return handleResponse<{ success?: boolean; message?: string }>(response);
}

/**
 * List users for admin user management (`GET /api/users-admin`, issue #45): server-side search
 * (`q`), role/state filters, sort and offset pagination.
 */
export async function listAdminUsers(params?: AdminUserListQuery): Promise<AdminUserListResponse> {
  const searchParams = new URLSearchParams();
  if (params?.q?.trim()) searchParams.set("q", params.q.trim());
  if (params?.role) searchParams.set("role", params.role);
  if (params?.state) searchParams.set("state", params.state);
  if (params?.sort) searchParams.set("sort", params.sort);
  if (params?.dir) searchParams.set("dir", params.dir);
  if (typeof params?.limit === "number") searchParams.set("limit", String(params.limit));
  if (typeof params?.offset === "number" && params.offset > 0) searchParams.set("offset", String(params.offset));
  const qs = searchParams.toString();
  const response = await fetch(`${API_BASE_URL}/users-admin${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminUserListResponse>(response);
}

/** One user with linked identities and recent audit events (`GET /api/users-admin/{id}`). */
export async function getAdminUser(userId: number): Promise<AdminUserDetailResponse> {
  const response = await fetch(`${API_BASE_URL}/users-admin/${userId}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminUserDetailResponse>(response);
}

/** Edit a user's handle or suspension state (`PATCH /api/users-admin/{id}`); audited server-side. */
export async function updateAdminUser(
  userId: number,
  data: AdminUserUpdateRequest
): Promise<AdminUserDetailResponse> {
  const response = await fetch(`${API_BASE_URL}/users-admin/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminUserDetailResponse>(response);
}

/**
 * Delete another person's account and data (`DELETE /api/users-admin/{id}`, #1214); audited
 * server-side. Call only after the admin has seen whose account it is and typed the confirmation
 * word; the body's confirmation value is what the API requires. `staleAdminRole` is the admin's
 * word that a suspended account's stored admin role is out of date. A 404 means the account is
 * already gone. The dialog cannot be closed while this runs, so it does not wait for ever.
 */
export async function deleteAdminUser(
  userId: number,
  options: { staleAdminRole?: boolean; note?: string } = {}
): Promise<AdminUserDeleteResponse> {
  const body: AdminUserDeleteRequest = {
    confirm: ACCOUNT_DELETE_CONFIRMATION,
    ...(options.staleAdminRole ? { staleAdminRole: true } : {}),
    ...(options.note ? { note: options.note } : {}),
  };
  const signal = AbortSignal.timeout(ACCOUNT_DELETE_TIMEOUT_MS);
  const authHeaders = await getAuthHeadersWithin(signal, { admin: true });
  const response = await fetch(`${API_BASE_URL}/users-admin/${userId}`, {
    method: "DELETE",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return handleResponse<AdminUserDeleteResponse>(response);
}

/** Merge one duplicate user into another (`POST /api/users-admin/merge`). */
export async function mergeAdminUsers(
  data: AdminUserMergeRequest
): Promise<AdminUserMergeResponse> {
  const response = await fetch(`${API_BASE_URL}/users-admin/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminUserMergeResponse>(response);
}

/** The invite list of the beta (`GET /api/invitations-admin`, #1177). */
export async function listInvitations(): Promise<AdminInvitationListResponse> {
  const response = await fetch(`${API_BASE_URL}/invitations-admin`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminInvitationListResponse>(response);
}

/** Puts people on the invite list; each new one is emailed while site email is on. */
export async function invitePeople(emails: string[]): Promise<AdminInviteResponse> {
  const response = await fetch(`${API_BASE_URL}/invitations-admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify({ emails }),
  });
  return handleResponse<AdminInviteResponse>(response);
}

/** Emails one invited person again. `waiting`: an email to them was already on its way. */
export async function resendInvitation(invitationId: number): Promise<{ result: "queued" | "waiting" }> {
  const response = await fetch(`${API_BASE_URL}/invitations-admin/${invitationId}/send`, {
    method: "POST",
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<{ result: "queued" | "waiting" }>(response);
}

/** Takes an address off the invite list. An account it started stays. */
export async function removeInvitation(invitationId: number): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/invitations-admin/${invitationId}`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  await handleResponse<{ removed: true }>(response);
}

/** Admin Sources tab: every data source with its permission and last job (`GET /api/sources-admin`). */
export async function listAdminSources(): Promise<AdminSourceListResponse> {
  const response = await fetch(`${API_BASE_URL}/sources-admin`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminSourceListResponse>(response);
}

/** One source with its notes and change history (`GET /api/sources-admin/{id}`). */
export async function getAdminSource(id: number): Promise<AdminSourceDetailResponse> {
  const response = await fetch(`${API_BASE_URL}/sources-admin/${id}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminSourceDetailResponse>(response);
}

/** Record a store's permission step (`PUT /api/sources-admin/{id}/permission`); audited server-side. */
export async function updateAdminSourcePermission(
  id: number,
  data: AdminSourcePermissionRequest
): Promise<AdminSourceDetailResponse> {
  const response = await fetch(`${API_BASE_URL}/sources-admin/${id}/permission`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminSourceDetailResponse>(response);
}

/** Turn a source on or off (`PUT /api/sources-admin/{id}/enabled`); 409 `permission_required` without an OK or `override`. */
export async function setAdminSourceEnabled(
  id: number,
  data: AdminSourceEnabledRequest
): Promise<AdminSourceDetailResponse> {
  const response = await fetch(`${API_BASE_URL}/sources-admin/${id}/enabled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminSourceDetailResponse>(response);
}

/** Admin Settings tab: every runtime setting with its deployed value and override (`GET /api/settings-admin`). */
export async function listRuntimeSettings(): Promise<RuntimeSettingsResponse> {
  const response = await fetch(`${API_BASE_URL}/settings-admin`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<RuntimeSettingsResponse>(response);
}

/** Override a runtime setting without a deploy (`PUT /api/settings-admin/{key}`); audited server-side. */
export async function saveRuntimeSetting(key: string, value: string): Promise<RuntimeSettingsResponse> {
  const response = await fetch(`${API_BASE_URL}/settings-admin/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify({ value }),
  });
  return handleResponse<RuntimeSettingsResponse>(response);
}

/** Remove an override, so the deployed value applies again (`DELETE /api/settings-admin/{key}`). */
export async function resetRuntimeSetting(key: string): Promise<RuntimeSettingsResponse> {
  const response = await fetch(`${API_BASE_URL}/settings-admin/${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<RuntimeSettingsResponse>(response);
}

/** Admin Sources tab: brands with shade counts, stores and ingest profile (`GET /api/brands-admin`). */
export async function listAdminBrands(): Promise<AdminBrandListResponse> {
  const response = await fetch(`${API_BASE_URL}/brands-admin`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminBrandListResponse>(response);
}

/** Add a brand (`POST /api/brands-admin`); 409 `brand_exists` carries the existing `brandId` in the error body. */
export async function createAdminBrand(data: AdminBrandCreateRequest): Promise<AdminBrandCreateResponse> {
  const response = await fetch(`${API_BASE_URL}/brands-admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminBrandCreateResponse>(response);
}

/** Edit a brand's ingest profile (`PUT /api/brands-admin/{id}/profile`). */
export async function updateAdminBrandProfile(
  id: number,
  data: AdminBrandProfileRequest
): Promise<AdminBrandCreateResponse> {
  const response = await fetch(`${API_BASE_URL}/brands-admin/${id}/profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminBrandCreateResponse>(response);
}

async function getBarcodesAdmin<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]));
  const response = await fetch(`${API_BASE_URL}/barcodes-admin/${path}?${query}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<T>(response);
}

/** Admin Barcodes tab (#1023): shared and learned codes per brand, most polishes without a code first. */
export const getBarcodeCoverage = (page: number, pageSize: number) =>
  getBarcodesAdmin<BarcodeCoverageResponse>("coverage", { page, pageSize });

/** What a code answers and how many people learned it; 400 when it is no barcode. */
export const lookupBarcode = (code: string) => getBarcodesAdmin<BarcodeLookupResponse>("lookup", { code });

/** Learned codes an admin may share; `minUsers` null = switched off. */
export const listBarcodeCandidates = (page: number, pageSize: number) =>
  getBarcodesAdmin<BarcodeCandidatesResponse>("candidates", { page, pageSize });

/** Codes that stand for two polishes. */
export const listBarcodeConflicts = (page: number, pageSize: number) =>
  getBarcodesAdmin<BarcodeConflictsResponse>("conflicts", { page, pageSize });

async function decideBarcode(action: string, data: BarcodeRetireRequest | BarcodeCandidateRequest): Promise<BarcodeLookupResponse> {
  const response = await fetch(`${API_BASE_URL}/barcodes-admin/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<BarcodeLookupResponse>(response);
}

/** Point a shared code at another polish; brings a retired one back. 409 `barcode_changed` when it is no longer as shown. */
export const moveBarcode = (data: BarcodeMoveRequest) => decideBarcode("move", data);

/** Take a shared code out of service; no feed can bring it back. */
export const retireBarcode = (data: BarcodeRetireRequest) => decideBarcode("retire", data);

/** Share a code several people learned, or leave it private until its count changes. 409 `candidate_changed`. */
export const promoteBarcode = (data: BarcodeCandidateRequest) => decideBarcode("promote", data);
export const dismissBarcode = (data: BarcodeCandidateRequest) => decideBarcode("dismiss", data);

/** Admin Hex Labeling queue (`GET /api/hex-labels-admin/queue`). */
export async function getHexLabelQueue(filters?: HexLabelQueueFilters): Promise<HexLabelQueueResponse> {
  const params = new URLSearchParams();
  if (filters?.brand?.trim()) params.set("brand", filters.brand.trim());
  if (filters?.disagreeOnly) params.set("disagreeOnly", "true");
  if (filters?.showLabeled) params.set("showLabeled", "true");
  if (filters?.includeWithoutImages) params.set("includeWithoutImages", "true");
  if (filters?.cursor) params.set("cursor", filters.cursor);
  if (typeof filters?.pageSize === "number") params.set("pageSize", String(filters.pageSize));
  const qs = params.toString();
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/queue${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<HexLabelQueueResponse>(response);
}

/** One shade's labeling payload for the polish detail page (`GET /api/hex-labels-admin/shades/{shadeId}`, #351). */
export async function getHexLabelShade(shadeId: string): Promise<HexLabelQueueItem> {
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/shades/${encodeURIComponent(shadeId)}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<HexLabelQueueItem>(response);
}

/** Save (create or replace) a shade's ground-truth hex label (`POST /api/hex-labels-admin/labels`). */
export async function saveHexLabel(data: HexLabelRequest): Promise<HexLabelSaveResponse> {
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/labels`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<HexLabelSaveResponse>(response);
}

/** Delete a manual hex label, e.g. to undo a save (`DELETE /api/hex-labels-admin/labels/{id}`). */
export async function deleteHexLabel(trainingSampleId: string): Promise<HexLabelDeleteResponse> {
  const response = await fetch(
    `${API_BASE_URL}/hex-labels-admin/labels/${encodeURIComponent(trainingSampleId)}`,
    {
      method: "DELETE",
      headers: await getAuthHeaders({ admin: true }),
    }
  );
  return handleResponse<HexLabelDeleteResponse>(response);
}

/** Promote a saved manual label's hex to the shade's vendor hex (`POST /api/hex-labels-admin/labels/{id}/promote`, #321). */
export async function promoteHexLabel(trainingSampleId: string): Promise<HexLabelPromoteResponse> {
  const response = await fetch(
    `${API_BASE_URL}/hex-labels-admin/labels/${encodeURIComponent(trainingSampleId)}/promote`,
    { method: "POST", headers: await getAuthHeaders({ admin: true }) }
  );
  return handleResponse<HexLabelPromoteResponse>(response);
}

/**
 * Undo a shade's vendor hex promotion (`DELETE /api/hex-labels-admin/shades/{shadeId}/promotion`, #321).
 * Keyed by shade so it also works after the promoted label was deleted.
 */
export async function undoVendorHexPromotion(shadeId: string): Promise<HexLabelPromoteResponse> {
  const response = await fetch(
    `${API_BASE_URL}/hex-labels-admin/shades/${encodeURIComponent(shadeId)}/promotion`,
    { method: "DELETE", headers: await getAuthHeaders({ admin: true }) }
  );
  return handleResponse<HexLabelPromoteResponse>(response);
}

/** One list of thermals, with the counts of all three (`GET /api/hex-labels-admin/thermals`, #1070). */
export async function getThermalLabels(state: ThermalLabelState, search = ""): Promise<ThermalLabelListResponse> {
  const params = new URLSearchParams({ state });
  if (search.trim()) params.set("search", search.trim());
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/thermals?${params}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<ThermalLabelListResponse>(response);
}

async function changeThermalColors(shadeId: string, path: string, method: string, body?: object): Promise<ThermalColorsResponse> {
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/shades/${encodeURIComponent(shadeId)}/two-colors${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(await getAuthHeaders({ admin: true })) },
    body: body && JSON.stringify(body),
  });
  return handleResponse<ThermalColorsResponse>(response);
}

/** Save both colors of a thermal and show them to users (`PUT …/shades/{shadeId}/two-colors`, #1070). */
export const saveThermalColors = (shadeId: string, request: HexLabelRequest) => changeThermalColors(shadeId, "", "PUT", request);

/** Take the second color away; the first one is not touched. */
export const removeThermalColor = (shadeId: string) => changeThermalColors(shadeId, "", "DELETE");

/** Put back what a save or a removal replaced; 409 when the colors changed again since. */
export const undoThermalColors = (shadeId: string, undoId: string) => changeThermalColors(shadeId, "/undo", "POST", { undoId });

/** Record that both colors of a thermal were looked at and are right; 409 when they changed since. */
export async function checkThermalLabel(shadeId: string, seen: ThermalCheckRequest): Promise<{ extraColor: ShadeExtraColor }> {
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/shades/${encodeURIComponent(shadeId)}/checked`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders({ admin: true })) },
    body: JSON.stringify(seen),
  });
  return handleResponse<{ extraColor: ShadeExtraColor }>(response);
}

/** Say that no picture of a thermal shows both states, or take that back. */
export async function setThermalNoPicture(shadeId: string, marked: boolean): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/hex-labels-admin/shades/${encodeURIComponent(shadeId)}/no-picture`, {
    method: marked ? "POST" : "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  await handleResponse<unknown>(response);
}

// ── Bottle eval samples (admin) ─────────────────────────────────────────────

/** Admin bottle eval samples, newest first (`GET /api/bottle-eval-admin/samples`). */
export async function listBottleEvalSamples(params?: {
  after?: string;
  limit?: number;
}): Promise<BottleEvalSampleListResponse> {
  const query = new URLSearchParams();
  if (params?.after) query.set("after", params.after);
  if (typeof params?.limit === "number") query.set("limit", String(params.limit));
  const qs = query.toString();
  const response = await fetch(`${API_BASE_URL}/bottle-eval-admin/samples${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<BottleEvalSampleListResponse>(response);
}

/** Create a labeled bottle eval sample (`POST /api/bottle-eval-admin/samples`, 201). */
export async function createBottleEvalSample(body: BottleEvalSampleRequest): Promise<BottleEvalSampleResponse> {
  const response = await fetch(`${API_BASE_URL}/bottle-eval-admin/samples`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(body),
  });
  return handleResponse<BottleEvalSampleResponse>(response);
}

/** Add one photographed surface to a sample (`POST /api/bottle-eval-admin/samples/{id}/frames`, 201). */
export async function addBottleEvalFrame(
  sampleId: string,
  body: BottleEvalFrameRequest
): Promise<BottleEvalFrameAddResponse> {
  const response = await fetch(
    `${API_BASE_URL}/bottle-eval-admin/samples/${encodeURIComponent(sampleId)}/frames`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
      body: JSON.stringify(body),
    }
  );
  return handleResponse<BottleEvalFrameAddResponse>(response);
}

/** Delete a sample and its frames (`DELETE /api/bottle-eval-admin/samples/{id}`, 204). */
export async function deleteBottleEvalSample(sampleId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/bottle-eval-admin/samples/${encodeURIComponent(sampleId)}`, {
    method: "DELETE",
    headers: await getAuthHeaders({ admin: true }),
  });
  if (!response.ok) {
    await handleResponse<unknown>(response);
  }
}

/** Delete one frame of a sample (`DELETE /api/bottle-eval-admin/samples/{id}/frames/{frameId}`, 204). */
export async function deleteBottleEvalFrame(sampleId: string, frameId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/bottle-eval-admin/samples/${encodeURIComponent(sampleId)}/frames/${encodeURIComponent(frameId)}`,
    { method: "DELETE", headers: await getAuthHeaders({ admin: true }) }
  );
  if (!response.ok) {
    await handleResponse<unknown>(response);
  }
}

// ── Private nail photos (#270) ──────────────────────────────────────────────

function nailPhotoUrl(inventoryItemId: string | number): string {
  return `${API_BASE_URL}/inventory/${encodeURIComponent(String(inventoryItemId))}/nail-photo`;
}

/** The caller's private on-nail photo for one of their inventory items (`{ photo: null }` when none). */
export async function getNailPhoto(inventoryItemId: string | number): Promise<NailPhotoResponse> {
  const response = await fetch(nailPhotoUrl(inventoryItemId), {
    headers: await getAuthHeaders(),
    cache: "no-store",
  });
  return handleResponse<NailPhotoResponse>(response);
}

/**
 * Upload or replace the nail photo. `image` is a base64 data URL (see `prepareNailPhotoUpload`);
 * the server re-encodes it and strips all metadata (EXIF/GPS) before storing it privately.
 */
export async function uploadNailPhoto(
  inventoryItemId: string | number,
  image: string
): Promise<NailPhotoResponse> {
  const response = await fetch(nailPhotoUrl(inventoryItemId), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ image }),
  });
  return handleResponse<NailPhotoResponse>(response);
}

/** Delete the nail photo (idempotent; 204). */
export async function deleteNailPhoto(inventoryItemId: string | number): Promise<void> {
  const response = await fetch(nailPhotoUrl(inventoryItemId), {
    method: "DELETE",
    headers: await getAuthHeaders(),
  });
  if (!response.ok) {
    await handleResponse<unknown>(response);
  }
}

/** The catalog's polish to offer for a private one (`GET /api/polishes/{id}/catalog-match`). Asked by the page, so never a sign-in. */
export async function getCatalogMatch(id: string | number, signal?: AbortSignal): Promise<CatalogMatchResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes/${encodeURIComponent(String(id))}/catalog-match`, {
    headers: await getAuthHeaders({ interactive: false }),
    signal,
  });
  return handleResponse<CatalogMatchResponse>(response);
}

/** Take the offered catalog polish, or say no for good (`POST /api/polishes/{id}/catalog-match`). */
export async function answerCatalogMatch(
  id: string | number,
  data: CatalogMatchAnswerRequest
): Promise<CatalogMatchAnswerResponse> {
  const response = await fetch(`${API_BASE_URL}/polishes/${encodeURIComponent(String(id))}/catalog-match`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(data),
  });
  return handleResponse<CatalogMatchAnswerResponse>(response);
}

/** List the admin review queue of `user_submitted` shades (`GET /api/shades-admin/review`). */
export async function listShadeReviewQueue(params?: {
  state?: ShadeReviewQueueState;
  page?: number;
  pageSize?: number;
  q?: string;
  candidates?: number;
}): Promise<ShadeReviewListResponse> {
  const searchParams = new URLSearchParams();
  if (params?.state) searchParams.set("state", params.state);
  if (typeof params?.page === "number") searchParams.set("page", String(params.page));
  if (typeof params?.pageSize === "number") searchParams.set("pageSize", String(params.pageSize));
  if (params?.q?.trim()) searchParams.set("q", params.q.trim());
  if (typeof params?.candidates === "number") searchParams.set("candidates", String(params.candidates));
  const qs = searchParams.toString();
  const response = await fetch(`${API_BASE_URL}/shades-admin/review${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<ShadeReviewListResponse>(response);
}

/** Merge candidates for one submission, optionally searched by name (`GET .../{id}/candidates`). */
export async function getShadeReviewCandidates(
  shadeId: string | number,
  params?: { q?: string; limit?: number }
): Promise<ShadeReviewCandidatesResponse> {
  const searchParams = new URLSearchParams();
  if (params?.q?.trim()) searchParams.set("q", params.q.trim());
  if (typeof params?.limit === "number") searchParams.set("limit", String(params.limit));
  const qs = searchParams.toString();
  const response = await fetch(
    `${API_BASE_URL}/shades-admin/review/${encodeURIComponent(String(shadeId))}/candidates${qs ? `?${qs}` : ""}`,
    { headers: await getAuthHeaders({ admin: true }) }
  );
  return handleResponse<ShadeReviewCandidatesResponse>(response);
}

async function postShadeReviewAction<T>(shadeId: string | number, action: string, body: unknown): Promise<T> {
  const response = await fetch(
    `${API_BASE_URL}/shades-admin/review/${encodeURIComponent(String(shadeId))}/${action}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
      body: JSON.stringify(body ?? {}),
    }
  );
  return handleResponse<T>(response);
}

/** Approve a submission (optionally with edits): it becomes an `active` catalog shade. */
export async function approveShadeReview(
  shadeId: string | number,
  data: ShadeReviewApproveRequest = {}
): Promise<ShadeReviewActionResponse> {
  return postShadeReviewAction<ShadeReviewActionResponse>(shadeId, "approve", data);
}

/** Merge a submission into an active shade, reassigning every inventory row. */
export async function mergeShadeReview(
  shadeId: string | number,
  data: ShadeReviewMergeRequest
): Promise<ShadeReviewMergeResponse> {
  return postShadeReviewAction<ShadeReviewMergeResponse>(shadeId, "merge", data);
}

/** Reject a submission: it stays private to its submitter. */
export async function rejectShadeReview(
  shadeId: string | number,
  data: ShadeReviewRejectRequest = {}
): Promise<ShadeReviewActionResponse> {
  return postShadeReviewAction<ShadeReviewActionResponse>(shadeId, "reject", data);
}

// ── Product categories (#349, #347) ─────────────────────────────────────────

/**
 * Re-classify every catalog shade (`POST /api/shades-admin/product-category/backfill`). Dry run
 * unless `dryRun: false`; returns the report either way.
 */
export async function runProductCategoryBackfill(
  data: ProductCategoryBackfillRequest = {}
): Promise<ProductCategoryBackfillReport> {
  const response = await fetch(`${API_BASE_URL}/shades-admin/product-category/backfill`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<ProductCategoryBackfillReport>(response);
}

/**
 * One batch of a keyset-paginated admin backfill (`POST /api/<path>`, e.g.
 * `images-admin/variants/backfill`); the admin console's Backfills tab loops over the reports.
 */
export async function runAdminBackfillBatch(
  path: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const response = await fetch(`${API_BASE_URL}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(body),
  });
  return handleResponse<Record<string, unknown>>(response);
}

/** Browse shades by product category (`GET /api/shades-admin/product-category`). */
export async function listShadesByProductCategory(params?: {
  categories?: ProductCategory[];
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<ShadeProductCategoryListResponse> {
  const searchParams = new URLSearchParams();
  if (params?.categories && params.categories.length > 0) searchParams.set("category", params.categories.join(","));
  if (params?.q?.trim()) searchParams.set("q", params.q.trim());
  if (typeof params?.page === "number") searchParams.set("page", String(params.page));
  if (typeof params?.pageSize === "number") searchParams.set("pageSize", String(params.pageSize));
  const qs = searchParams.toString();
  const response = await fetch(`${API_BASE_URL}/shades-admin/product-category${qs ? `?${qs}` : ""}`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<ShadeProductCategoryListResponse>(response);
}

/** Admin override of a shade's category (`PUT /api/shades-admin/{id}/product-category`); sticky. */
export async function setShadeProductCategory(
  shadeId: string | number,
  productCategory: ProductCategory
): Promise<ShadeProductCategoryUpdateResponse> {
  const response = await fetch(
    `${API_BASE_URL}/shades-admin/${encodeURIComponent(String(shadeId))}/product-category`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
      body: JSON.stringify({ productCategory }),
    }
  );
  return handleResponse<ShadeProductCategoryUpdateResponse>(response);
}

/**
 * Admin override of a shade's whole finish list, primary first (`PUT /api/shades-admin/{id}/finishes`);
 * sticky: ingestion never changes it afterwards.
 */
export async function setShadeFinishes(shadeId: string | number, finishes: string[]): Promise<ShadeFinishesUpdateResponse> {
  const response = await fetch(`${API_BASE_URL}/shades-admin/${encodeURIComponent(String(shadeId))}/finishes`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify({ finishes }),
  });
  return handleResponse<ShadeFinishesUpdateResponse>(response);
}

/** The connector products behind a shade, with raw + normalized JSON (`GET /api/shades-admin/{id}/source-products`). */
export async function getShadeSourceProducts(shadeId: string | number): Promise<ShadeSourceProductsResponse> {
  const response = await fetch(
    `${API_BASE_URL}/shades-admin/${encodeURIComponent(String(shadeId))}/source-products`,
    { headers: await getAuthHeaders({ admin: true }) }
  );
  return handleResponse<ShadeSourceProductsResponse>(response);
}

// ── Shareable wishlist (#268) ───────────────────────────────────────────────
// Behind the server-side SHAREABLE_WISHLIST_ENABLED flag: while it is off every route answers
// 404 `{ code: "feature_disabled" }`, which the client treats as "feature unavailable".

/** Long enough for a server that has to start first (see `ACCOUNT_TIMEOUT_MS`), so no button waits forever. */
const SHARE_TIMEOUT_MS = 30_000;

/** Both public reads. A POST, because the server logs request URLs and a token opens the page. */
async function readShared<T>(route: "shared-wishlist" | "shared-look", token: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token } satisfies PublicShareRequest),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(SHARE_TIMEOUT_MS),
  });
  return handleResponse<T>(response);
}

/** An owner's request. One time limit covers renewing the sign-in, which can hang too, and the request (#936). */
async function ownerShareFetch(
  route: string,
  { json, ...init }: { method?: string; cache?: RequestCache; json?: unknown } = {}
): Promise<Response> {
  const signal = AbortSignal.timeout(SHARE_TIMEOUT_MS);
  const headers = await getAuthHeadersWithin(signal);
  if (json !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${API_BASE_URL}/${route}`, { ...init, headers, body: json === undefined ? undefined : JSON.stringify(json), signal });
}

async function isFeatureDisabled(response: Response): Promise<boolean> {
  if (response.status !== 404) return false;
  const body = (await response.clone().json().catch(() => null)) as { code?: unknown } | null;
  return body?.code === WISHLIST_SHARE_FEATURE_DISABLED_CODE;
}

/** The caller's share-link status, or null when the feature is disabled on the server. */
export async function getWishlistShare(): Promise<WishlistShareStatus | null> {
  const response = await ownerShareFetch("wishlist-share", { cache: "no-store" });
  if (await isFeatureDisabled(response)) return null;
  return handleResponse<WishlistShareStatus>(response);
}

/** Turn the share link on (a live link is kept), with an optional public display name. */
export async function enableWishlistShare(data: WishlistShareEnableRequest = {}): Promise<WishlistShareStatus> {
  return writeWishlistShare("POST", data);
}

/** Rename the live link. Never turns sharing on: `ApiError` 404 `share_off` when there is no link. */
export async function renameWishlistShare(data: WishlistShareEnableRequest): Promise<WishlistShareStatus> {
  return writeWishlistShare("PATCH", data);
}

async function writeWishlistShare(method: "POST" | "PATCH", data: WishlistShareEnableRequest): Promise<WishlistShareStatus> {
  const response = await ownerShareFetch("wishlist-share", { method, json: data });
  return handleResponse<WishlistShareStatus>(response);
}

/** Replace the share token; the previous link stops working at once. `ApiError` 404 `share_off` when there is no link. */
export async function rotateWishlistShare(): Promise<WishlistShareStatus> {
  const response = await ownerShareFetch("wishlist-share/rotate", { method: "POST" });
  return handleResponse<WishlistShareStatus>(response);
}

/** Revoke the share link; it 404s immediately. */
export async function revokeWishlistShare(): Promise<WishlistShareStatus> {
  const response = await ownerShareFetch("wishlist-share", { method: "DELETE" });
  return handleResponse<WishlistShareStatus>(response);
}

/**
 * Anonymous read of a shared wishlist. The link's token goes in the request body, never the address, which the
 * server's request log keeps. Never sends the reader's own sign-in. Throws `ApiError` (404 for an
 * unknown, rotated or revoked token or a disabled feature; 429 when rate-limited).
 */
export async function getPublicWishlist(token: string): Promise<PublicWishlistResponse> {
  return readShared<PublicWishlistResponse>("shared-wishlist", token);
}

// ── Email ───────────────────────────────────────────────────────────────────

/**
 * Turns optional email off for the person an email's unsubscribe link was made for (#1081). Anonymous,
 * with the token in a header as for share links. Throws `ApiError` (404 for an unknown token).
 */
export async function unsubscribeFromEmail(token: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/email/unsubscribe`, {
    method: "POST",
    headers: { Authorization: `Share ${encodeURIComponent(token)}` },
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  await handleResponse<{ unsubscribed: true }>(response);
}

// ── Shareable looks ─────────────────────────────────────────────────────────
// Behind the server-side SHAREABLE_LOOKS_ENABLED flag, with the same `feature_disabled` 404 as the
// wishlist while it is off.

/** The caller's live look share links, or null when the feature is disabled on the server. */
export async function listLookShares(): Promise<LookShareListResponse | null> {
  const response = await ownerShareFetch("look-share", { cache: "no-store" });
  if (await isFeatureDisabled(response)) return null;
  return handleResponse<LookShareListResponse>(response);
}

/** Share a saved look (a live link is kept; a new token after a revoke), with an optional display name. */
export async function createLookShare(data: LookShareCreateRequest): Promise<LookShareStatus> {
  return writeLookShare("POST", data);
}

/** Rename a look's live link. Never makes a new one: `ApiError` 404 `share_off` when it is off. */
export async function renameLookShare(data: LookShareCreateRequest): Promise<LookShareStatus> {
  return writeLookShare("PATCH", data);
}

async function writeLookShare(method: "POST" | "PATCH", data: LookShareCreateRequest): Promise<LookShareStatus> {
  const response = await ownerShareFetch("look-share", { method, json: data });
  return handleResponse<LookShareStatus>(response);
}

/** Turn a saved look's link off; it answers 410 immediately. */
export async function revokeLookShare(lookKey: string): Promise<LookShareStatus> {
  const response = await ownerShareFetch(`look-share?key=${encodeURIComponent(lookKey)}`, { method: "DELETE" });
  return handleResponse<LookShareStatus>(response);
}

/**
 * Anonymous read of a shared look. The token goes in the body, as for a wishlist. Never sends the
 * reader's own sign-in. Throws `ApiError` (404 for an
 * unknown token, a deleted look or a disabled feature; 410 for a link turned off; 429 when
 * rate-limited).
 */
export async function getPublicLook(token: string): Promise<PublicLookResponse> {
  return readShared<PublicLookResponse>("shared-look", token);
}

// ── Feature flags (#313) ────────────────────────────────────────────────────

/** Public feature flags, asked without signing in. For the user-facing features use `getUserFeatures`. */
export async function getFeatureFlags(): Promise<FeatureFlagsResponse> {
  const response = await fetch(`${API_BASE_URL}/config/flags`);
  return handleResponse<FeatureFlagsResponse>(response);
}

/**
 * The user-facing features as the signed-in person sees them (#969), and the public flags. Read them
 * with `useUserFeatures` and `useFeatureFlags`, which share one request (`lib/config-flags.ts`).
 * `interactive: false` for the timer: it may not send someone to the sign-in while they are typing.
 */
export async function getUserFeatures(
  options: AccessTokenOptions
): Promise<FeatureFlagsResponse> {
  const headers = await getAuthHeaders(options);
  // Without a token the server would answer for a stranger, and that answer would be kept.
  if (!headers.Authorization) throw new Error("No access token");
  const response = await fetch(`${API_BASE_URL}/config/flags`, { headers, cache: "no-store" });
  return handleResponse<FeatureFlagsResponse>(response);
}

/** Admin Features tab: every feature with its switch and audience (`GET /api/feature-flags-admin`). */
export async function listAdminFeatures(): Promise<AdminFeatureFlagListResponse> {
  const response = await fetch(`${API_BASE_URL}/feature-flags-admin`, {
    headers: await getAuthHeaders({ admin: true }),
  });
  return handleResponse<AdminFeatureFlagListResponse>(response);
}

/** Switch a feature or change who sees it (`PUT /api/feature-flags-admin/{name}`); audited server-side. */
export async function updateAdminFeature(
  name: UserFeatureName,
  data: AdminFeatureFlagUpdateRequest
): Promise<AdminFeatureFlag> {
  const response = await fetch(`${API_BASE_URL}/feature-flags-admin/${name}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders({ admin: true }) },
    body: JSON.stringify(data),
  });
  return handleResponse<AdminFeatureFlag>(response);
}
