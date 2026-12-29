/**
 * Rapid Add shelf mode (#21 follow-up): a running list of this session's verdicts, so a shopper
 * can check a shelf of bottles one after another and act on them afterwards.
 *
 * Every finished scan becomes a `ShelfEntry` (newest first). A second scan of the same barcode
 * is flagged in place ("Scanned already") instead of appended. Entries hold only ids, names,
 * hexes and verdicts — never frame or image data or private `v3` image URLs — and live in
 * `localStorage` per user (`shelfStorageKey`), so iOS evicting a background tab mid-shelf does
 * not lose them (#527). A shelf not changed for `SHELF_MAX_AGE_MS` (7 days) is dropped on read;
 * it is cleared by Clear shelf and on sign-out (`clearAllShelves`).
 *
 * Nothing here adds to the collection: the page calls the API and then records it with `acted`, or
 * with `auto_added` when inventory mode added the bottle without a tap (#533).
 *
 * In inventory mode a result that needs an answer waits here (`hold`), with what it takes to answer
 * it later: the candidates of a pick list, or the suggested new shade.
 */
import {
  deriveCreateCard,
  isStoppingDupe,
  type CaptureBrandConflict,
  type CaptureBrandRef,
  type CaptureOwnershipRelationship,
  type CreateCardModel,
  type PolishDupeHint,
  type StoragePlaceRef,
} from "swatchwatch-shared";
import type { SavedNotice } from "./bottle-rapid-add";
import type { CaptureVerdict } from "./capture-verdict";
import { HOLD_REASONS, type HoldReason } from "./inventory-mode";
import { clearStoredScans } from "./rapid-add-resume";

/** The chip a shelf entry shows. `pick` and `create` are made by inventory mode only. */
export type ShelfVerdict = "owned" | "wishlist" | "near_dupe" | "new" | "not_found" | "pick" | "create";

/** What the user did with an entry from Rapid Add (the verdict card or the shelf). */
export type ShelfActed = "added" | "wishlisted" | "bought_another";

export interface ShelfDupe {
  /** `high` = close dupe, `medium` = near dupe (the dupe finder grades). */
  grade: "high" | "medium";
  /** "Brand Shade" of the best owned dupe. */
  name: string;
}

/** One shade of a pick list that waits for its answer. */
export interface ShelfCandidate {
  shadeId: string;
  display: string;
  hex?: string;
  /** As it was when scanned; it is read again when the list is answered. */
  relationship?: CaptureOwnershipRelationship;
}

/** The question a bottle of an inventory run asks. `skipped` can still be answered from the shelf. */
export interface ShelfHold {
  reason: HoldReason;
  state: "waiting" | "skipped" | "done";
}

/**
 * The save an answer sent. The server knows it by `id` (`saveId`): the same answer sent again, also
 * after a reload, changes nothing more, and a different one takes it back first.
 */
export interface ShelfAttempt {
  id: string;
  status: "owned" | "wishlist";
}

export interface ShelfEntry {
  /** Stable key: `gtin:<code>` for barcode scans, `capture:<id>` otherwise. */
  key: string;
  captureId: string | null;
  gtin?: string;
  format?: string;
  shadeId?: string;
  display?: string;
  hex?: string;
  /** Finish names, for the painted tip. */
  finishes?: string[];
  verdict: ShelfVerdict;
  /** Bottles owned when known (owned entries, and after Add / "I bought another"). */
  quantity?: number;
  dupe?: ShelfDupe;
  /** Owned polishes of a similar color, when none is a close dupe: said beside it, never asked about. */
  similarCount?: number;
  /** Set once the user acted on it; the entry shows the new state. */
  acted?: ShelfActed;
  /** Brand/shade learned by a label scan, for the manual add link of a not-found entry. */
  brand?: string;
  shadeName?: string;
  /** The inventory run that made it (#533); everything below is set by inventory mode only. */
  run?: string;
  hold?: ShelfHold;
  /** Where the run put its bottles when this one was scanned (#1117); it goes there however late it is answered. */
  place?: StoragePlaceRef;
  /** Added without a tap, or that add taken back. */
  auto?: "added" | "undone";
  candidates?: ShelfCandidate[];
  /** The new shade the photos suggest, for the create card. */
  card?: CreateCardModel;
  /** The typed brand and the one read off the bottle disagree: said before a shade is made under either. */
  conflict?: CaptureBrandConflict;
  /** A save that was sent and has not been confirmed; it may have landed. */
  attempt?: ShelfAttempt;
  /** The server said that the last bottle of this scan cannot be taken back, so Undo is not offered. */
  undoRefused?: boolean;
  firstScannedAt: number;
  lastScannedAt: number;
  scanCount: number;
}

export interface ShelfState {
  entries: ShelfEntry[];
  /** Key of the entry the latest scan matched an earlier one (for the "Scanned already" flag). */
  repeatKey: string | null;
  /** Entry the scan in progress made; its later verdicts update it (`verdict`), until `scan_ended`. */
  currentKey: string | null;
}

/** No catalog shade yet: only typing it in (or its question) gives it one. */
const UNKNOWN_VERDICTS: ReadonlySet<ShelfVerdict> = new Set(["not_found", "pick", "create"]);

export const EMPTY_SHELF: ShelfState = { entries: [], repeatKey: null, currentKey: null };

/** The most entries kept; the oldest finished ones drop off beyond it (`isKeptEntry`). */
export const SHELF_MAX_ENTRIES = 100;

export const SHELF_STORAGE_PREFIX = "swatchwatch.rapid-add.shelf";

/** A stored shelf not changed for this long is dropped when read (#527). */
export const SHELF_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Per-user localStorage key; without a user id, one shared key (cleared on sign-out too). */
export function shelfStorageKey(userId: string | null | undefined): string {
  return userId ? `${SHELF_STORAGE_PREFIX}:${userId}` : SHELF_STORAGE_PREFIX;
}

export function shelfEntryKey(input: { gtin?: string; captureId?: string | null }): string | null {
  if (input.gtin) return `gtin:${input.gtin}`;
  if (input.captureId) return `capture:${input.captureId}`;
  return null;
}

/**
 * The shelf entry for a verdict, or null when there is nothing to key it by (no barcode and no
 * capture session). Finalize-based verdicts (`owned` / `added`) already changed the collection,
 * so they arrive acted on.
 */
export function shelfEntryFromVerdict(
  verdict: CaptureVerdict,
  context: {
    captureId: string | null;
    now: number;
    quantityRestored?: boolean;
    /** Inventory mode: a pick list and a create card are kept to be answered later. */
    keepUnanswered?: boolean;
  },
): ShelfEntry | null {
  const base = { captureId: context.captureId, firstScannedAt: context.now, lastScannedAt: context.now, scanCount: 1 };
  switch (verdict.kind) {
    case "checked": {
      const key = shelfEntryKey({ gtin: verdict.gtin || undefined, captureId: context.captureId });
      if (!key) return null;
      const entry: ShelfEntry = {
        ...base,
        key,
        verdict:
          verdict.relationship === "owned" ? "owned" : verdict.relationship === "wishlisted" ? "wishlist" : "new",
        display: verdict.display,
      };
      if (verdict.gtin) entry.gtin = verdict.gtin;
      if (verdict.shadeId) entry.shadeId = verdict.shadeId;
      if (verdict.hex) entry.hex = verdict.hex;
      if (verdict.finishes) entry.finishes = verdict.finishes;
      if (typeof verdict.quantity === "number") entry.quantity = verdict.quantity;
      if (verdict.similarCount) entry.similarCount = verdict.similarCount;
      if (verdict.wishlistedNow) entry.acted = "wishlisted";
      return entry;
    }
    case "near_dupe": {
      const key = shelfEntryKey({ gtin: verdict.gtin || undefined, captureId: context.captureId });
      if (!key) return null;
      const entry: ShelfEntry = {
        ...base,
        key,
        verdict: "near_dupe",
        display: verdict.display,
        shadeId: verdict.shadeId,
      };
      if (verdict.gtin) entry.gtin = verdict.gtin;
      if (verdict.hex) entry.hex = verdict.hex;
      if (verdict.finishes) entry.finishes = verdict.finishes;
      const dupe = shelfDupeFromHint({
        shadeId: verdict.shadeId,
        best: verdict.dupes.dupes[0] ?? null,
        dupeCount: verdict.dupes.dupeCount,
        highCount: verdict.dupes.highCount,
      });
      if (dupe) entry.dupe = dupe;
      return entry;
    }
    case "unknown_barcode": {
      const entry: ShelfEntry = { ...base, key: `gtin:${verdict.gtin}`, gtin: verdict.gtin, verdict: "not_found" };
      if (verdict.format) entry.format = verdict.format;
      return entry;
    }
    case "owned": {
      const key = shelfEntryKey({ captureId: context.captureId });
      if (!key) return null;
      const entry: ShelfEntry = {
        ...base,
        key,
        verdict: "owned",
        display: verdict.display,
        quantity: context.quantityRestored ? verdict.previousQuantity : verdict.quantity,
      };
      if (!context.quantityRestored) entry.acted = "bought_another";
      if (verdict.shadeId) entry.shadeId = verdict.shadeId;
      if (verdict.hex) entry.hex = verdict.hex;
      if (verdict.finishes) entry.finishes = verdict.finishes;
      return entry;
    }
    case "added": {
      const key = shelfEntryKey({ captureId: context.captureId });
      if (!key) return null;
      const entry: ShelfEntry = { ...base, key, verdict: "new", display: verdict.display, acted: "added", quantity: verdict.quantity ?? 1 };
      if (verdict.shadeId) entry.shadeId = verdict.shadeId;
      if (verdict.hex) entry.hex = verdict.hex;
      if (verdict.finishes) entry.finishes = verdict.finishes;
      return entry;
    }
    case "add": {
      const key = shelfEntryKey({ gtin: verdict.evidence.gtin, captureId: context.captureId });
      if (!key) return null;
      const entry: ShelfEntry = { ...base, key, verdict: "not_found" };
      if (verdict.display) entry.display = verdict.display;
      if (verdict.evidence.gtin) entry.gtin = verdict.evidence.gtin;
      if (verdict.evidence.brand) entry.brand = verdict.evidence.brand;
      if (verdict.evidence.shadeName) entry.shadeName = verdict.evidence.shadeName;
      return entry;
    }
    case "pick": {
      const key = shelfEntryKey({ captureId: context.captureId });
      if (!key || !context.keepUnanswered) return null;
      const entry: ShelfEntry = {
        ...base,
        key,
        verdict: "pick",
        candidates: verdict.candidates.flatMap(({ shadeId, display, hex, ownership }) =>
          shadeId ? [{ shadeId, display, ...(hex ? { hex } : {}), relationship: ownership.relationship }] : [],
        ),
      };
      const card = deriveCreateCard(verdict.check, { afterNoneOfThese: true });
      return card ? withCard(entry, card) : entry;
    }
    case "create_card": {
      const key = shelfEntryKey({ captureId: context.captureId });
      if (!key || !context.keepUnanswered) return null;
      const entry = withCard({ ...base, key, verdict: "create" }, verdict.card);
      if (verdict.card.hex) entry.hex = verdict.card.hex;
      return entry;
    }
    default:
      return null;
  }
}

function withCard(entry: ShelfEntry, card: CreateCardModel): ShelfEntry {
  return {
    ...entry,
    card,
    ...(card.brand ? { brand: card.brand } : {}),
    ...(card.shadeName ? { shadeName: card.shadeName } : {}),
    ...(card.gtin ? { gtin: card.gtin } : {}),
  };
}

/**
 * The owned close dupe of a dupe-finder hint, which holds a bottle or marks it; null when nothing
 * owned is that close (`isStoppingDupe`, #1041). Similar colors are `similarCountFromHint`.
 */
export function shelfDupeFromHint(hint: PolishDupeHint | null | undefined): ShelfDupe | null {
  const best = hint?.best;
  if (!best || !isStoppingDupe(best)) return null;
  return { grade: best.grade === "high" ? "high" : "medium", name: [best.brand, best.name].filter(Boolean).join(" ") };
}

/** How many owned polishes are only similar; undefined for none, or when there is a close dupe to name. */
export function similarCountFromHint(hint: PolishDupeHint | null | undefined): number | undefined {
  return hint?.best && !isStoppingDupe(hint.best) ? hint.dupeCount : undefined;
}

/**
 * A bottle of a run that would be added or confirmed, after the look at what the user owns: held for a
 * close dupe, as it is on the first scan, else with the similar colors to mention.
 */
export function withDupeHint(entry: ShelfEntry, hint: PolishDupeHint | null | undefined): ShelfEntry {
  const next: ShelfEntry = { ...entry };
  delete next.dupe;
  delete next.similarCount;
  const dupe = shelfDupeFromHint(hint);
  if (dupe) {
    return { ...next, dupe, verdict: "near_dupe", hold: { reason: "near_dupe", state: entry.hold?.state ?? "waiting" } };
  }
  const similarCount = similarCountFromHint(hint);
  return similarCount ? { ...next, similarCount } : next;
}

/** Whether a dupe check is worth making for an entry: a catalog shade the user doesn't own. */
export function shelfNeedsDupeCheck(entry: Pick<ShelfEntry, "verdict" | "shadeId" | "acted">): boolean {
  return Boolean(entry.shadeId) && entry.verdict === "new" && !entry.acted;
}

export type ShelfAction =
  /** A verdict of the scan in progress: updates its entry, or adds one for its first verdict. */
  | { type: "verdict"; entry: ShelfEntry; clearActed?: boolean }
  /** "Scan next": the next verdict starts a new entry. */
  | { type: "scan_ended" }
  | { type: "scanned"; entry: ShelfEntry }
  /**
   * A later verdict of the same scan (the card's Add / ♡ / undo, or a label photo after an
   * unknown barcode) updates the entry the scan made, whatever key the new verdict would get.
   */
  | { type: "verdict_updated"; key: string; entry: ShelfEntry; clearActed?: boolean }
  /** The save of a scan was taken back; `restored`: what the polish is again, null when it is not the user's any more. */
  | { type: "undone"; captureId: string; restored: { status: string; quantity: number } | null; shadeDeleted: boolean }
  | { type: "acted"; key: string; acted: ShelfActed | undefined; quantity?: number }
  | { type: "undo_refused"; key: string }
  /** The manual form saved a bottle: the not-found entry of that scan, if any, shows it. */
  | { type: "manual_saved"; save: ManualSave }
  | { type: "dupe_resolved"; key: string; dupe: ShelfDupe | null; similarCount?: number }
  /**
   * Inventory mode (#533): a result of the run. The same bottle that waits already (`waitingTwin`) is
   * not asked about twice. `entry.hold` stays on a bottle being added until `auto_added` clears it, so
   * a page closed in between leaves it waiting, not lost.
   */
  | { type: "run_result"; entry: ShelfEntry }
  | { type: "auto_added"; key: string }
  /** `quantity`: bottles left when one was counted on top since; absent when the polish is off the list. */
  | { type: "auto_undone"; key: string; quantity?: number }
  /** The server says this scan did not add the polish: it is the user's own, and stays. */
  | { type: "auto_disowned"; key: string }
  /** The add found the polish on the list, or did not go through. */
  | { type: "held"; key: string; reason: HoldReason; quantity?: number }
  | { type: "hold_state"; key: string; state: ShelfHold["state"] }
  /** An answer turned the bottle into another question (or a finished one); it keeps its key and times. */
  | { type: "replaced"; key: string; entry: ShelfEntry }
  /** Without an `attempt`: it was answered. */
  | { type: "attempt"; key: string; attempt?: ShelfAttempt }
  /** Another tab changed the stored shelf. */
  | { type: "synced"; entries: ShelfEntry[] }
  | { type: "hydrated"; entries: ShelfEntry[] }
  /** Bottles that wait stay, and with `run` those it can still undo. */
  | { type: "cleared"; run?: string | null };

function replaceEntry(state: ShelfState, key: string, update: (entry: ShelfEntry) => ShelfEntry): ShelfState {
  const index = state.entries.findIndex((entry) => entry.key === key);
  if (index < 0) return state;
  const entries = state.entries.slice();
  entries[index] = update(entries[index]);
  return { ...state, entries };
}

/** Not dropped to make room: a bottle that waits, and one this run can still undo. */
export function isKeptEntry(entry: Pick<ShelfEntry, "hold" | "auto" | "run">, run: string | null | undefined): boolean {
  return entry.hold?.state === "waiting" || (entry.auto === "added" && Boolean(run) && entry.run === run);
}

/** `incoming` on top, the oldest finished entries off the end. With nothing to drop it is not taken. */
function withNewEntry(entries: readonly ShelfEntry[], incoming: ShelfEntry): ShelfEntry[] {
  const next = [...entries];
  while (next.length >= SHELF_MAX_ENTRIES) {
    const drop = next.findLastIndex((entry) => !isKeptEntry(entry, incoming.run));
    if (drop < 0) return next;
    next.splice(drop, 1);
  }
  return [incoming, ...next];
}

/** The entry that already asks about this bottle: the same shade, or the same unknown barcode. */
export function waitingTwin(entries: readonly ShelfEntry[], incoming: ShelfEntry): ShelfEntry | undefined {
  return entries.find(
    (entry) =>
      entry.hold?.state === "waiting" &&
      // Two adds on their way are two requests, and each needs its own answer.
      entry.hold.reason !== "save_failed" &&
      entry.hold.reason === incoming.hold?.reason &&
      (incoming.shadeId
        ? entry.shadeId === incoming.shadeId
        : !entry.shadeId && Boolean(incoming.gtin) && entry.gtin === incoming.gtin),
  );
}

/** Whether a `verdict` dispatch would start a new entry (rather than update the current one). */
export function shelfStartsEntry(state: ShelfState): boolean {
  return !state.currentKey || !state.entries.some((entry) => entry.key === state.currentKey);
}

export function shelfReducer(state: ShelfState, action: ShelfAction): ShelfState {
  switch (action.type) {
    case "verdict": {
      if (!shelfStartsEntry(state)) {
        return shelfReducer(state, {
          type: "verdict_updated",
          key: state.currentKey as string,
          entry: action.entry,
          clearActed: action.clearActed,
        });
      }
      return { ...shelfReducer(state, { type: "scanned", entry: action.entry }), currentKey: action.entry.key };
    }
    case "scan_ended":
      return state.currentKey === null ? state : { ...state, currentKey: null };
    case "scanned": {
      const incoming = action.entry;
      const existing = state.entries.find((entry) => entry.key === incoming.key);
      if (!existing) {
        return { ...state, entries: withNewEntry(state.entries, incoming), repeatKey: null };
      }
      // The same scan, brought back after a reload: not a second look at the bottle.
      if (incoming.captureId && existing.captureId === incoming.captureId) {
        return shelfReducer(state, { type: "verdict_updated", key: incoming.key, entry: incoming });
      }
      // Same bottle again: keep its place and first-scan time, refresh what the new scan knows.
      return {
        ...replaceEntry(state, incoming.key, (entry) => ({
          ...entry,
          ...incoming,
          firstScannedAt: entry.firstScannedAt,
          lastScannedAt: incoming.lastScannedAt,
          scanCount: entry.scanCount + 1,
          acted: incoming.acted ?? entry.acted,
          dupe: incoming.dupe ?? entry.dupe,
        })),
        repeatKey: incoming.key,
      };
    }
    case "verdict_updated":
      return replaceEntry(state, action.key, (entry) => {
        const incoming = action.entry;
        // The chip keeps what the shelf showed when scanned, unless the scan only now found it.
        const next: ShelfEntry = {
          ...entry,
          verdict: entry.verdict === "not_found" ? incoming.verdict : entry.verdict,
          captureId: incoming.captureId ?? entry.captureId,
        };
        // A save without an answer was of the polish the entry was then.
        if (incoming.shadeId && incoming.shadeId !== entry.shadeId) delete next.attempt;
        for (const field of ["shadeId", "display", "hex", "finishes", "quantity", "brand", "shadeName"] as const) {
          if (incoming[field] !== undefined) (next as unknown as Record<string, unknown>)[field] = incoming[field];
        }
        if (incoming.acted) next.acted = incoming.acted;
        else if (action.clearActed) delete next.acted;
        return next;
      });
    case "acted":
      return replaceEntry(state, action.key, (entry) => {
        const next: ShelfEntry = { ...entry };
        if (action.acted) next.acted = action.acted;
        else delete next.acted;
        delete next.attempt;
        delete next.undoRefused;
        if (action.acted && next.hold) next.hold = { ...next.hold, state: "done" };
        if (typeof action.quantity === "number") next.quantity = action.quantity;
        return next;
      });
    case "undo_refused":
      return replaceEntry(state, action.key, (entry) => ({ ...entry, undoRefused: true }));
    case "undone": {
      const entry = state.entries.find((e) => e.captureId === action.captureId);
      if (!entry) return state;
      return replaceEntry(state, entry.key, (current) => {
        const { restored } = action;
        const next: ShelfEntry = { ...current };
        delete next.acted;
        delete next.quantity;
        // The undo closed its name too: the next save needs one of its own.
        delete next.attempt;
        if (restored?.status === "wishlist") next.verdict = "wishlist";
        if (restored?.status === "owned") Object.assign(next, { verdict: "owned", quantity: restored.quantity });
        if (action.shadeDeleted) {
          // The polish is gone with its shade: what is left is a bottle to add by hand.
          next.verdict = "not_found";
          delete next.shadeId;
          const [brand, ...name] = (current.display ?? "").split(" — ");
          if (brand && name.length > 0) {
            next.brand = brand;
            next.shadeName = name.join(" — ");
          }
        }
        return next;
      });
    }
    case "manual_saved": {
      const { captureId, gtin, shadeId, display, hex, quantity, status } = action.save;
      const unknown = state.entries.filter((e) => UNKNOWN_VERDICTS.has(e.verdict));
      // Two scans can carry one barcode: the scan the form was opened from comes first.
      const entry =
        (captureId && unknown.find((e) => e.captureId === captureId)) || (gtin && unknown.find((e) => e.gtin === gtin));
      if (!entry || (status !== "owned" && status !== "wishlist")) return state;
      return replaceEntry(state, entry.key, (e) => ({
        ...e,
        shadeId,
        display,
        ...(hex ? { hex } : {}),
        ...(quantity !== undefined ? { quantity } : {}),
        acted: status === "owned" ? "added" : "wishlisted",
        ...(e.hold ? { hold: { ...e.hold, state: "done" } } : {}),
      }));
    }
    case "run_result": {
      const twin = waitingTwin(state.entries, action.entry);
      if (twin) {
        return {
          ...replaceEntry(state, twin.key, (entry) => ({
            ...entry,
            lastScannedAt: action.entry.lastScannedAt,
            scanCount: entry.scanCount + 1,
          })),
          repeatKey: twin.key,
        };
      }
      return { ...state, entries: withNewEntry(state.entries, action.entry), repeatKey: null };
    }
    case "auto_added":
      return replaceEntry(state, action.key, (entry) => {
        const next: ShelfEntry = { ...entry, auto: "added", acted: "added", quantity: 1 };
        delete next.hold;
        return next;
      });
    case "auto_undone":
      return replaceEntry(state, action.key, (entry) => {
        const next: ShelfEntry = { ...entry, auto: "undone" };
        delete next.attempt;
        if (action.quantity === undefined) {
          delete next.acted;
          delete next.quantity;
        } else {
          next.quantity = action.quantity;
        }
        return next;
      });
    case "auto_disowned":
      return replaceEntry(state, action.key, (entry) => ({ ...entry, auto: undefined }));
    case "held":
      return replaceEntry(state, action.key, (entry) => {
        const { reason, quantity } = action;
        const next: ShelfEntry = { ...entry, hold: { reason, state: "waiting" } };
        if (reason === "owned" || reason === "wishlist") next.verdict = reason;
        if (reason === "owned" && quantity !== undefined) next.quantity = quantity;
        return next;
      });
    case "hold_state":
      return replaceEntry(state, action.key, (entry) => {
        if (!entry.hold) return entry;
        const next: ShelfEntry = { ...entry, hold: { ...entry.hold, state: action.state } };
        if (action.state === "done") delete next.attempt;
        return next;
      });
    case "replaced":
      return replaceEntry(state, action.key, (entry) => ({
        ...action.entry,
        key: entry.key,
        captureId: entry.captureId,
        run: entry.run,
        firstScannedAt: entry.firstScannedAt,
        lastScannedAt: entry.lastScannedAt,
        scanCount: entry.scanCount,
        // It belonged to the shade the entry was before.
        attempt: undefined,
      }));
    case "attempt":
      return replaceEntry(state, action.key, (entry) => ({ ...entry, attempt: action.attempt }));
    case "synced":
      return { ...state, entries: action.entries };
    case "dupe_resolved":
      return replaceEntry(state, action.key, (entry) => {
        const next: ShelfEntry = { ...entry };
        if (action.dupe) {
          next.dupe = action.dupe;
          if (next.verdict === "new") next.verdict = "near_dupe";
        } else {
          delete next.dupe;
        }
        if (!action.dupe && action.similarCount) next.similarCount = action.similarCount;
        else delete next.similarCount;
        return next;
      });
    case "hydrated":
      return { ...EMPTY_SHELF, entries: action.entries.slice(0, SHELF_MAX_ENTRIES) };
    case "cleared": {
      const entries = state.entries.filter((entry) => isKeptEntry(entry, action.run));
      return entries.length > 0 ? { ...EMPTY_SHELF, entries } : EMPTY_SHELF;
    }
    default:
      return state;
  }
}

/**
 * Where an entry stands now, after any action: an added entry counts as owned, a wishlisted one
 * as wishlist.
 */
export function shelfStatus(entry: Pick<ShelfEntry, "verdict" | "acted">): ShelfVerdict {
  if (entry.acted === "added" || entry.acted === "bought_another") return "owned";
  if (entry.acted === "wishlisted") return "wishlist";
  return entry.verdict;
}

export interface ShelfCounts {
  total: number;
  owned: number;
  wishlist: number;
  /** New to the user, near-dupes included. */
  new: number;
  nearDupe: number;
  notFound: number;
  /** "Which one is it?" lists. */
  pick: number;
}

/** Counts strip: by what each entry was when scanned (the shelf as the shopper found it). */
export function shelfCounts(entries: readonly Pick<ShelfEntry, "verdict">[]): ShelfCounts {
  const counts: ShelfCounts = { total: entries.length, owned: 0, wishlist: 0, new: 0, nearDupe: 0, notFound: 0, pick: 0 };
  for (const entry of entries) {
    if (entry.verdict === "owned") counts.owned += 1;
    else if (entry.verdict === "wishlist") counts.wishlist += 1;
    else if (entry.verdict === "not_found" || entry.verdict === "create") counts.notFound += 1;
    else if (entry.verdict === "pick") counts.pick += 1;
    else {
      counts.new += 1;
      if (entry.verdict === "near_dupe") counts.nearDupe += 1;
    }
  }
  return counts;
}

export const SHELF_VERDICT_LABELS: Record<ShelfVerdict, string> = {
  owned: "Owned",
  wishlist: "Wishlist",
  near_dupe: "Near-dupe",
  new: "New",
  not_found: "Not found",
  pick: "Which one?",
  create: "Not in the catalog",
};

/**
 * The bottle count a shelf action sets, from the polish as it is now, for an entry without a scan the server
 * could count by. The entry's own count can be days old, and counting from it would lower the count or miss
 * a bottle. A wishlist or archived polish holds no bottles, whatever count it kept; one in Destash does.
 */
export function shelfQuantity(
  current: { status?: string | null; quantity?: number | null },
  action: "add" | "bought_another",
): number {
  const held = current.status === "owned" || current.status === "destash" ? Math.max(current.quantity ?? 1, 1) : 0;
  return action === "bought_another" ? held + 1 : Math.max(held, 1);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A scan the server knows, by whose name it can count a save once and take it back. */
export const isUuid = (captureId: string | null | undefined): captureId is string => UUID_RE.test(captureId ?? "");

/** The quick actions an entry offers now. */
export type ShelfQuickAction = "add" | "wishlist" | "bought_another" | "manual" | "review" | "undo";

export function shelfQuickActions(
  entry: Pick<ShelfEntry, "verdict" | "acted" | "shadeId" | "captureId" | "hold" | "auto" | "undoRefused">,
): ShelfQuickAction[] {
  if (entry.hold && entry.hold.state !== "done") return ["review"];
  if (entry.auto === "added" && entry.captureId) return entry.shadeId ? ["undo", "bought_another"] : ["undo"];
  const status = shelfStatus(entry);
  if (UNKNOWN_VERDICTS.has(entry.verdict) && !entry.acted) return ["manual"];
  // The bottle counted last can be taken back, also after a reload (#1039).
  if (entry.acted === "bought_another" && entry.shadeId && isUuid(entry.captureId) && !entry.undoRefused) {
    return ["undo", "bought_another"];
  }
  if (status === "owned") return entry.shadeId ? ["bought_another"] : [];
  if (!entry.shadeId) return entry.captureId && !entry.acted ? ["add"] : [];
  if (status === "wishlist") return ["add"];
  return ["add", "wishlist"];
}

/** "just now", "2 min ago", "1 h ago" for the entry's time line. */
export function formatShelfAge(then: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

// ── localStorage ────────────────────────────────────────────────────────────────────────────

type ShelfStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const VERDICTS = new Set(Object.keys(SHELF_VERDICT_LABELS) as ShelfVerdict[]);
const ACTED = new Set<ShelfActed>(["added", "wishlisted", "bought_another"]);

function optionalString(value: unknown, max = 300): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const HEX_PATTERN = /^#?[0-9a-f]{3,8}$/i;
const HOLD_STATES = new Set<ShelfHold["state"]>(["waiting", "skipped", "done"]);
const RELATIONSHIPS = new Set<CaptureOwnershipRelationship>(["owned", "wishlisted", "notOwned"]);
/** As many as the pick card lists (`PICK_CANDIDATE_MAX`). */
const MAX_CANDIDATES = 5;

function optionalHex(value: unknown): string | undefined {
  // Only a plain hex; anything else (e.g. a data URI) is never stored or read back.
  return typeof value === "string" && HEX_PATTERN.test(value) ? value : undefined;
}

function parseCandidates(value: unknown): ShelfCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_CANDIDATES).flatMap((item: Record<string, unknown> | null) => {
    const shadeId = optionalString(item?.shadeId);
    const display = optionalString(item?.display);
    if (!shadeId || !display) return [];
    const hex = optionalHex(item?.hex);
    const relationship = item?.relationship as CaptureOwnershipRelationship;
    return [
      { shadeId, display, ...(hex ? { hex } : {}), ...(RELATIONSHIPS.has(relationship) ? { relationship } : {}) },
    ];
  });
}

function parseCard(value: unknown): CreateCardModel | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const captureId = optionalString(raw.captureId);
  if (!captureId) return undefined;
  const source = raw.brandSource;
  return {
    captureId,
    brand: optionalString(raw.brand) ?? "",
    brandSource: source === "hint" || source === "barcode" || source === "read" ? source : null,
    brandNeedsConfirm: raw.brandNeedsConfirm === true,
    shadeName: optionalString(raw.shadeName) ?? "",
    hex: optionalHex(raw.hex) ?? null,
    finish: optionalString(raw.finish) ?? null,
    gtin: optionalString(raw.gtin) ?? null,
  };
}

function parseAttempt(value: unknown): ShelfAttempt | undefined {
  const raw = value as Record<string, unknown> | null | undefined;
  const id = optionalString(raw?.id, 64);
  if (!raw || !id || (raw.status !== "owned" && raw.status !== "wishlist")) return undefined;
  return { id, status: raw.status };
}

function parseBrand(value: unknown): CaptureBrandRef | undefined {
  const raw = value as Record<string, unknown> | null | undefined;
  const name = optionalString(raw?.name);
  const source = raw?.source;
  if (!name || (source !== "hint" && source !== "barcode" && source !== "read")) return undefined;
  return { brandId: optionalString(raw?.brandId) ?? null, name, source };
}

function parseConflict(value: unknown): CaptureBrandConflict | undefined {
  const raw = value as Record<string, unknown> | null | undefined;
  const hinted = parseBrand(raw?.hinted);
  const read = parseBrand(raw?.read);
  return hinted && read ? { hinted, read } : undefined;
}

/**
 * The inventory-mode fields of a stored entry, onto `entry`. A question whose content cannot be read
 * back still waits, as a bottle to scan again or type in: it is never dropped.
 */
function parseRunFields(raw: Record<string, unknown>, entry: ShelfEntry): void {
  const run = optionalString(raw.run, 64);
  if (run) entry.run = run;
  if (raw.auto === "added" || raw.auto === "undone") entry.auto = raw.auto;
  const attempt = parseAttempt(raw.attempt);
  if (attempt) entry.attempt = attempt;
  const conflict = parseConflict(raw.conflict);
  if (conflict) entry.conflict = conflict;
  const candidates = parseCandidates(raw.candidates);
  if (candidates.length > 0) entry.candidates = candidates;
  const card = parseCard(raw.card);
  if (card) entry.card = card;
  const hold = raw.hold as { reason?: unknown; state?: unknown } | null | undefined;
  if (hold && typeof hold === "object" && HOLD_STATES.has(hold.state as ShelfHold["state"])) {
    const reason = (HOLD_REASONS as readonly unknown[]).includes(hold.reason) ? (hold.reason as HoldReason) : "unknown";
    entry.hold = { reason, state: hold.state as ShelfHold["state"] };
  }
  const unreadable = (entry.verdict === "pick" && !entry.candidates) || (entry.verdict === "create" && !entry.card);
  if (unreadable && !entry.acted) {
    entry.verdict = "not_found";
    if (entry.hold) entry.hold.reason = "unknown";
  }
}

/** One stored entry, or null when it is not a well-formed entry (dropped on read). */
function parseEntry(value: unknown): ShelfEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const key = optionalString(raw.key);
  const verdict = raw.verdict as ShelfVerdict;
  const firstScannedAt = finiteNumber(raw.firstScannedAt);
  const lastScannedAt = finiteNumber(raw.lastScannedAt);
  if (!key || !VERDICTS.has(verdict) || firstScannedAt === undefined || lastScannedAt === undefined) return null;
  const entry: ShelfEntry = {
    key,
    captureId: optionalString(raw.captureId) ?? null,
    verdict,
    firstScannedAt,
    lastScannedAt,
    scanCount: Math.max(1, Math.floor(finiteNumber(raw.scanCount) ?? 1)),
  };
  for (const field of ["gtin", "format", "shadeId", "display", "brand", "shadeName"] as const) {
    const text = optionalString(raw[field]);
    if (text) entry[field] = text;
  }
  const hex = optionalHex(raw.hex);
  if (hex) entry.hex = hex;
  if (Array.isArray(raw.finishes)) {
    entry.finishes = raw.finishes.filter((f): f is string => typeof f === "string" && /^[\w -]{1,40}$/.test(f)).slice(0, 10);
  }
  const quantity = finiteNumber(raw.quantity);
  if (quantity !== undefined) entry.quantity = quantity;
  const similarCount = finiteNumber(raw.similarCount);
  if (similarCount !== undefined && similarCount > 0) entry.similarCount = Math.floor(similarCount);
  if (ACTED.has(raw.acted as ShelfActed)) entry.acted = raw.acted as ShelfActed;
  const dupe = raw.dupe as Record<string, unknown> | undefined;
  if (dupe && (dupe.grade === "high" || dupe.grade === "medium") && typeof dupe.name === "string") {
    entry.dupe = { grade: dupe.grade, name: dupe.name.slice(0, 300) };
  }
  const place = raw.place as Record<string, unknown> | undefined;
  if (typeof place?.id === "string" && /^\d{1,15}$/.test(place.id) && typeof place.name === "string") {
    entry.place = { id: place.id, name: place.name.slice(0, 100) };
  }
  parseRunFields(raw, entry);
  return entry;
}

export function parseShelfEntries(raw: string | null): ShelfEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseEntry)
      .filter((entry): entry is ShelfEntry => entry !== null)
      .slice(0, SHELF_MAX_ENTRIES);
  } catch {
    return [];
  }
}

/** Serialize through `parseEntry`'s allowlist so nothing but the known fields is ever stored. */
export function serializeShelfEntries(entries: readonly ShelfEntry[]): string {
  return JSON.stringify(entries.map((entry) => parseEntry(entry)).filter(Boolean));
}

/** How far in the future a saved time may be (clock changes) before the shelf counts as stale. */
const SHELF_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

interface StoredShelf {
  savedAt: number;
  entries: ShelfEntry[];
}

/** `{ savedAt, entries }`, or null for anything else (corrupt, or the old bare-array format). */
function parseStoredShelf(raw: string | null): StoredShelf | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const savedAt = finiteNumber(record.savedAt);
    if (savedAt === undefined || !Array.isArray(record.entries)) return null;
    return { savedAt, entries: parseShelfEntries(JSON.stringify(record.entries)) };
  } catch {
    return null;
  }
}

/** True when a shelf saved at `savedAt` is older than `SHELF_MAX_AGE_MS` (or saved in the future). */
export function isShelfExpired(savedAt: number, now: number): boolean {
  const age = now - savedAt;
  return age > SHELF_MAX_AGE_MS || age < -SHELF_CLOCK_SKEW_MS;
}

export function safeShelfStorage(): ShelfStore | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The stored shelf; a stale, corrupt or old-format one is removed and reads as empty. */
export function readShelf(storage: ShelfStore | null | undefined, key: string, now: number = Date.now()): ShelfEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (raw === null) return [];
    const stored = parseStoredShelf(raw);
    if (!stored || isShelfExpired(stored.savedAt, now)) {
      storage.removeItem(key);
      return [];
    }
    return stored.entries;
  } catch {
    return [];
  }
}

/**
 * Save the shelf with the time it changed (an empty one removes the key). Writing the entries
 * already stored keeps their `savedAt`, so opening the page does not keep a stale shelf alive.
 * Storage failures are ignored.
 */
export function writeShelf(
  storage: ShelfStore | null | undefined,
  key: string,
  entries: readonly ShelfEntry[],
  now: number = Date.now(),
): void {
  if (!storage) return;
  try {
    if (entries.length === 0) {
      storage.removeItem(key);
      return;
    }
    const serialized = serializeShelfEntries(entries);
    const current = parseStoredShelf(storage.getItem(key));
    if (current && !isShelfExpired(current.savedAt, now) && serializeShelfEntries(current.entries) === serialized) {
      return;
    }
    storage.setItem(key, `{"savedAt":${now},"entries":${serialized}}`);
  } catch {
    // Quota or blocked storage: the shelf just doesn't survive a reload.
  }
}

/** Remove every user's shelf (sign-out). */
export function clearAllShelves(storage: ShelfStore | null | undefined): void {
  if (!storage) return;
  // The open scan is the same user's and goes the same way.
  clearStoredScans(storage);
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && (key === SHELF_STORAGE_PREFIX || key.startsWith(`${SHELF_STORAGE_PREFIX}:`))) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

// ── Back from the manual form ────────────────────────────────────────────────────────────────

/** What the manual form saved for Rapid Add, left in sessionStorage for the page to pick up once (#786). */
export interface ManualSave {
  /** The scan the form was opened from, when there was one. */
  captureId?: string;
  gtin?: string;
  shadeId: string;
  display: string;
  hex?: string;
  status?: string;
  quantity?: number;
  /** It was on the user's list already, says the server: the scan was saved to that polish. */
  alreadyHeld?: boolean;
}

const MANUAL_SAVE_KEY = "swatchwatch.rapid-add.manual-save";

/** Blocked storage loses only the "Added" line and the shelf entry's update. */
export function leaveManualSave(storage: Pick<Storage, "setItem"> | null | undefined, save: ManualSave): void {
  try {
    storage?.setItem(MANUAL_SAVE_KEY, JSON.stringify(save));
  } catch {
    // Quota or blocked storage.
  }
}

/** The save left by the manual form, once: reading it empties it. */
export function takeManualSave(storage: Pick<Storage, "getItem" | "setItem"> | null | undefined): ManualSave | null {
  try {
    const raw = storage?.getItem(MANUAL_SAVE_KEY);
    if (!raw) return null;
    storage?.setItem(MANUAL_SAVE_KEY, "");
    const save = JSON.parse(raw) as ManualSave | null;
    return save && typeof save.shadeId === "string" && typeof save.display === "string" ? save : null;
  } catch {
    return null;
  }
}

/** The line above the camera for it, as after any other save. */
export function manualSaveNotice(save: ManualSave): SavedNotice {
  const bottles = save.quantity ?? 1;
  const text =
    // The count says what happened, whichever way it was held: a bottle more, the same number, or the first.
    save.alreadyHeld && save.status === "owned"
      ? `Saved. You have ${bottles} ${bottles === 1 ? "bottle" : "bottles"}`
      : save.status === "owned" ? "Added to your collection" : save.status === "wishlist" ? "Saved to your wishlist" : "Saved";
  return { text, display: save.display, shadeId: save.shadeId, ...(save.hex ? { hex: save.hex } : {}) };
}

// ── Telemetry ───────────────────────────────────────────────────────────────────────────────

/** `action` values of `rapid_add.shelf_action` (documented in docs/observability-plan.md). */
export type ShelfTelemetryAction = ShelfQuickAction | "clear" | "repeat_scan";

export const SHELF_ACTION_EVENT = "rapid_add.shelf_action";

export function shelfActionEvent(
  action: ShelfTelemetryAction,
  shelfSize: number,
  verdict?: ShelfVerdict,
): { name: typeof SHELF_ACTION_EVENT; properties: Record<string, string | number> } {
  return {
    name: SHELF_ACTION_EVENT,
    properties: { action, shelfSize, ...(verdict ? { verdict } : {}) },
  };
}
