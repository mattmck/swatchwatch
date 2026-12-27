import type { LookWear, SavedLook, SavedLookReplaceOption, SavedLookStep } from "swatchwatch-shared";
import {
  MAX_SAVED_LOOKS,
  SAVED_LOOK_SHARED_CODE,
  SAVED_LOOKS_FULL_CODE,
  savedLookKey,
  validateSavedLookInput,
} from "swatchwatch-shared";
import type { Look, Vibe } from "./looks";

/**
 * Saved looks. The source of truth is the caller's `user_look` rows (`GET/POST/PATCH/DELETE /api/looks`).
 * localStorage keeps two lists:
 *
 * - **pending** (`SAVED_LOOKS_PENDING_KEY`): saves the server has not accepted yet (offline, an API
 *   without the endpoint). Kept per account (`pendingLooksKey`), so they survive sign-out without
 *   reaching anyone else. Uploaded on the next successful load (`looksToUpload`) and then cleared. Also
 *   a new name the account has not taken (`nameOnly`), sent again on each load until it has.
 * - **cache** (`SAVED_LOOKS_CACHE_KEY`): the last list the server returned, shown while loading or
 *   offline. It is never uploaded, so a look deleted on another device does not come back.
 *
 * Only what is needed to show the look again and re-wear it is stored: names, hexes, roles and
 * shade ids.
 */
/**
 * An entry of the pending list: a look the account does not have or, with `nameOnly`, one it has whose
 * new name it has not taken yet.
 */
export interface PendingLook extends SavedLook {
  nameOnly?: true;
}

export { MAX_SAVED_LOOKS };
export type { SavedLook, SavedLookStep };

/**
 * Saves not yet on the server. The key on its own is the pre-endpoint one, which held no account:
 * `device-account.ts` moves what is in it under its owner.
 */
export const SAVED_LOOKS_PENDING_KEY = "swatchwatch.looks.saved.v1";
/** The last server list, for display while loading or offline. */
export const SAVED_LOOKS_CACHE_KEY = "swatchwatch.looks.cache.v1";

/** The pending list of one account (the MSAL account id; null without sign-in, as in dev bypass). */
export function pendingLooksKey(accountId: string | null): string {
  return accountId ? `${SAVED_LOOKS_PENDING_KEY}:${accountId}` : SAVED_LOOKS_PENDING_KEY;
}

export function toSavedLook(look: Look, vibe: Vibe, now: Date): SavedLook {
  const steps: SavedLookStep[] = look.steps.map((step) => ({
    role: step.role,
    label: step.label,
    hex: step.hex,
    source: step.source,
    ...(step.polish ? { shadeId: step.polish.id, brand: step.polish.brand, name: step.polish.name } : {}),
  }));
  return {
    id: savedLookKey(look.templateId, steps),
    templateId: look.templateId,
    name: look.name,
    savedAt: now.toISOString(),
    vibe,
    steps,
  };
}

/**
 * Newest first, deduped by id. Nothing is cut here: only the API knows whether the account is full,
 * and it asks which look to replace.
 */
export function addSavedLook(list: readonly SavedLook[], look: SavedLook): SavedLook[] {
  return [look, ...list.filter((l) => l.id !== look.id)];
}

/** `list` with the look of `next`'s key replaced by it, in the same place. */
export function replaceSavedLook(list: readonly SavedLook[], next: SavedLook): SavedLook[] {
  return list.map((l) => (l.id === next.id ? next : l));
}

export function removeSavedLook(list: readonly SavedLook[], id: string): SavedLook[] {
  return list.filter((l) => l.id !== id);
}

/** A stored or fetched look, validated by the same rule as the API; null when malformed. */
export function toValidSavedLook(value: unknown): PendingLook | null {
  const result = validateSavedLookInput(value);
  if (!result.ok) return null;
  const { savedAt, worn, nameOnly } = value as { savedAt?: unknown; worn?: unknown; nameOnly?: unknown };
  if (typeof savedAt !== "string" || !Number.isFinite(Date.parse(savedAt))) return null;
  return { ...result.look, savedAt, ...(isLookWear(worn) ? { worn } : {}), ...(nameOnly === true ? { nameOnly } : {}) };
}

function isLookWear(value: unknown): value is LookWear {
  const { count, lastOn } = (value ?? {}) as { count?: unknown; lastOn?: unknown };
  return typeof count === "number" && count > 0 && typeof lastOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(lastOn);
}

/** Parse the stored list; anything malformed is dropped rather than thrown. */
export function parseSavedLooks(raw: string | null): PendingLook[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => toValidSavedLook(item) ?? []);
  } catch {
    return [];
  }
}

/** Local looks the server doesn't have yet (saved before the endpoint existed, or offline), oldest first. */
export function looksToUpload(local: readonly PendingLook[], server: readonly SavedLook[]): PendingLook[] {
  const onServer = new Set(server.map((l) => l.id));
  return local.filter((l) => !l.nameOnly && !onServer.has(l.id)).reverse();
}

/** The unsent names the account still differs from. One for a look it no longer has is over. */
export function namesToSend(local: readonly PendingLook[], server: readonly SavedLook[]): PendingLook[] {
  const names = new Map(server.map((l) => [l.id, l.name]));
  return local.filter((l) => l.nameOnly && names.has(l.id) && names.get(l.id) !== l.name);
}

/** What is left of the pending list, in its order, once the account holds `server`. */
export function stillPending(local: readonly PendingLook[], server: readonly SavedLook[]): PendingLook[] {
  const left = new Set([...looksToUpload(local, server), ...namesToSend(local, server)]);
  return local.filter((l) => left.has(l));
}

/** The pending list with a new name on one of its looks; what is unsent about it stays as it was. */
export function renamePending(local: readonly PendingLook[], id: string, name: string): PendingLook[] {
  return local.map((l) => (l.id === id ? { ...l, name } : l));
}

/**
 * The pending list after `sent` was taken by the account as `stored`: a name it was given on this device
 * since then is still to be sent.
 */
export function noteNewName(local: readonly PendingLook[], sent: SavedLook, stored: SavedLook): PendingLook[] {
  return local.map((l) => (l.id === sent.id && l.name !== sent.name ? { ...stored, name: l.name, nameOnly: true } : l));
}

/** Everything to show, newest first: the account's looks under their latest names, and those only on this device. */
export function looksToShow(server: readonly SavedLook[], pending: readonly PendingLook[]): SavedLook[] {
  const names = new Map(pending.flatMap((l) => (l.nameOnly ? [[l.id, l.name] as const] : [])));
  return mergeSavedLooks(
    server.map((l) => ({ ...l, name: names.get(l.id) ?? l.name })),
    pending.filter((l) => !l.nameOnly)
  );
}

/** Server looks merged with not-yet-uploaded local ones, newest first. */
export function mergeSavedLooks(server: readonly SavedLook[], local: readonly SavedLook[]): SavedLook[] {
  const byId = new Map<string, SavedLook>();
  for (const look of [...server, ...local]) if (!byId.has(look.id)) byId.set(look.id, look);
  return [...byId.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** Read a stored list; empty when storage is blocked or unavailable. */
export function readLookList(key: string): PendingLook[] {
  try {
    return parseSavedLooks(window.localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** Write a stored list (an empty list removes the key); returns false when storage is blocked or full. */
export function writeLookList(key: string, list: readonly SavedLook[]): boolean {
  try {
    if (list.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// ── Saves the API does not take as they are ──────────────────

/**
 * Why a save failed: the account is `full` (with what could be replaced), the API `rejected` the look
 * and always will, or it could not be reached (`later`), so the look can wait on this device.
 */
export type SaveFailure = { kind: "full"; options: SavedLookReplaceOption[] } | { kind: "rejected" } | { kind: "later" };

const REJECTED = new Set([400, 409, 413, 422]);

/** `error` is what `saveLookToServer` threw (an `ApiError` when the server answered). */
export function saveFailure(error: unknown): SaveFailure {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { code?: unknown; looks?: unknown } };
  if (status === 409 && (body?.code === SAVED_LOOKS_FULL_CODE || body?.code === SAVED_LOOK_SHARED_CODE) && Array.isArray(body.looks)) {
    return { kind: "full", options: body.looks as SavedLookReplaceOption[] };
  }
  return typeof status === "number" && REJECTED.has(status) ? { kind: "rejected" } : { kind: "later" };
}

/** The look to offer first: the oldest without a share link. Null when every one is shared, so the user must choose. */
export function suggestedReplacement(options: readonly SavedLookReplaceOption[]): string | null {
  return options.find((o) => !o.shared)?.id ?? null;
}
