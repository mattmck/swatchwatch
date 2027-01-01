/**
 * One run of inventory mode (#533): the switch and the run it belongs to, kept per user on this
 * device, what each result becomes on the shelf, the shelf's room, and what the run came to. Pure
 * apart from the storage passed in.
 */
import type { CaptureBrandConflict, CaptureReadSummary, Polish, PolishDupeHint, StoragePlaceRef } from "swatchwatch-shared";
import type { CaptureVerdict } from "./capture-verdict";
import { similarText } from "./dupes";
import { HOLD_COPY, spokenName, type HoldReason } from "./inventory-mode";
import {
  isKeptEntry,
  SHELF_MAX_ENTRIES,
  SHELF_STORAGE_PREFIX,
  shelfEntryFromVerdict,
  withDupeHint,
  type ShelfCandidate,
  type ShelfEntry,
} from "./rapid-add-shelf";

// ── The switch ──────────────────────────────────────────────────────────────────────────────

export const INVENTORY_MODE_STORAGE_PREFIX = "swatchwatch.rapid-add.inventory-mode";

export interface InventoryModeRecord {
  on: boolean;
  /** The run the next bottles belong to; null until the mode is first turned on, and after a run is done. */
  run: string | null;
  /** Says each result out loud with the device's own voice. */
  aloud: boolean;
  /** Shades whose automatic add this run took back: they are never added by themselves again in it. */
  undone: readonly string[];
}

export const INVENTORY_MODE_OFF: InventoryModeRecord = { on: false, run: null, aloud: false, undone: [] };

type RecordStore = Pick<Storage, "getItem" | "setItem">;

/** Per user; without a user id one shared key, which sign-out removes. */
export function inventoryModeStorageKey(userId: string | null | undefined): string {
  return userId ? `${INVENTORY_MODE_STORAGE_PREFIX}:${userId}` : INVENTORY_MODE_STORAGE_PREFIX;
}

/** The key of the user whose shelf this is. */
export function inventoryModeKeyOfShelf(shelfKey: string): string {
  return INVENTORY_MODE_STORAGE_PREFIX + shelfKey.slice(SHELF_STORAGE_PREFIX.length);
}

/** More than anyone takes back in one run. */
const MAX_UNDONE = 100;

/** Off for anything but a well-formed record. */
export function readInventoryMode(storage: RecordStore | null | undefined, key: string): InventoryModeRecord {
  try {
    const raw = JSON.parse(storage?.getItem(key) ?? "null") as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return INVENTORY_MODE_OFF;
    const run = typeof raw.run === "string" && raw.run.length > 0 && raw.run.length <= 64 ? raw.run : null;
    const undone = Array.isArray(raw.undone) ? raw.undone.filter((id): id is string => typeof id === "string") : [];
    return { on: raw.on === true, run, aloud: raw.aloud === true, undone: run ? undone.slice(-MAX_UNDONE) : [] };
  } catch {
    return INVENTORY_MODE_OFF;
  }
}

/** Blocked or full storage: the switch works for this visit only. */
export function writeInventoryMode(
  storage: RecordStore | null | undefined,
  key: string,
  record: InventoryModeRecord,
): void {
  try {
    storage?.setItem(key, JSON.stringify(record));
  } catch {
    // Nothing more can be done.
  }
}

/**
 * Sign-out ends every run on this device: the shelf it belonged to is wiped too. The switch itself
 * stays under its user's id, like their other settings.
 */
export function endInventoryRuns(storage: (RecordStore & Pick<Storage, "key" | "length">) | null | undefined): void {
  if (!storage) return;
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) {
    if (!key?.startsWith(`${INVENTORY_MODE_STORAGE_PREFIX}:`)) continue;
    writeInventoryMode(storage, key, { ...readInventoryMode(storage, key), run: null, undone: [] });
  }
}

// ── Shelf entries of a run ──────────────────────────────────────────────────────────────────

export interface RunEntryInput {
  captureId: string;
  run: string;
  now: number;
  reason: HoldReason;
  readSoFar?: CaptureReadSummary | null;
  brandConflict?: CaptureBrandConflict | null;
  /** Where the run puts its bottles now (#1117). */
  place?: StoragePlaceRef | null;
}

/**
 * The shelf entry of a result in a run. Keyed by its scan, not its barcode: a second bottle of the
 * same shade is a question of its own. It carries what was read, because the photos are gone after
 * about a day.
 */
export function runEntry(verdict: CaptureVerdict, input: RunEntryInput): ShelfEntry {
  const { captureId, run, now, reason, readSoFar } = input;
  const base = shelfEntryFromVerdict(verdict, { captureId, now, keepUnanswered: true });
  const entry: ShelfEntry = {
    ...(base ?? { verdict: "not_found", firstScannedAt: now, lastScannedAt: now, scanCount: 1 }),
    key: `capture:${captureId}`,
    captureId,
    run,
    hold: { reason, state: "waiting" },
    ...(input.place ? { place: input.place } : {}),
  };
  if (input.brandConflict) entry.conflict = input.brandConflict;
  const { brand, shadeName, gtin, hex } = readSoFar ?? {};
  if (!entry.brand && brand) entry.brand = brand.name;
  if (!entry.shadeName && shadeName) entry.shadeName = shadeName;
  if (!entry.gtin && gtin) entry.gtin = gtin;
  // The color of the glass says more about an unknown bottle than nothing; a known shade has its own.
  if (!entry.shadeId && !entry.hex && hex) entry.hex = hex;
  return entry;
}

/** A bottle whose lookup failed: all there is, is its scan and what was read. */
export function checkFailedEntry(input: Omit<RunEntryInput, "reason">): ShelfEntry {
  return runEntry({ kind: "add", evidence: {} }, { ...input, reason: "check_failed" });
}

/** The user said which of the candidates it is: the entry is that shade now, as the user has it today. */
export function pickedEntry(
  entry: ShelfEntry,
  candidate: ShelfCandidate,
  current: Pick<Polish, "status" | "quantity" | "inventoryItemId">,
  hint: PolishDupeHint | null | undefined,
): ShelfEntry {
  const status = current.inventoryItemId ? current.status : undefined;
  const reason: HoldReason =
    status === "owned"
      ? "owned"
      : status === "wishlist"
        ? "wishlist"
        : status
          ? "had_before"
          : "confirm";
  const next: ShelfEntry = {
    ...entry,
    verdict: status === "owned" ? "owned" : status === "wishlist" ? "wishlist" : "new",
    shadeId: candidate.shadeId,
    display: candidate.display,
    hex: candidate.hex,
    hold: { reason, state: entry.hold?.state ?? "waiting" },
  };
  if (status === "owned") next.quantity = current.quantity ?? 1;
  return status ? next : withDupeHint(next, hint);
}

/** Back from a picked shade to its list. */
export function unpickedEntry(entry: ShelfEntry): ShelfEntry {
  const next: ShelfEntry = { ...entry, verdict: "pick", hold: { reason: "pick", state: entry.hold?.state ?? "waiting" } };
  for (const field of ["shadeId", "display", "hex", "quantity", "dupe", "similarCount"] as const) delete next[field];
  return next;
}

/** "None of these": what was read as a new shade, else a bottle to type in. */
export function noneOfTheseEntry(entry: ShelfEntry): ShelfEntry {
  const next = unpickedEntry(entry);
  next.verdict = entry.card ? "create" : "not_found";
  next.hold = { reason: entry.card ? "create" : "unknown", state: entry.hold?.state ?? "waiting" };
  delete next.candidates;
  return next;
}

// ── What waits, and the shelf's room ────────────────────────────────────────────────────────

/** Bottles waiting for the review, oldest first (the order they came out of the bin). `saving` are not decided yet. */
export function waitingEntries(entries: readonly ShelfEntry[], saving: ReadonlySet<string> = new Set()): ShelfEntry[] {
  return entries.filter((entry) => entry.hold?.state === "waiting" && !saving.has(entry.key)).reverse();
}

/** From here on the shelf says that it is nearly full. */
export const SHELF_NEARLY_FULL = SHELF_MAX_ENTRIES - 10;

/**
 * How the shelf's limit bears on this run. Nothing that waits, or that this run can still undo, is
 * ever dropped to make room; when only such bottles are left (`full`) the run stops before the next
 * one. `nearly` comes first, while the oldest finished bottles are about to drop off the list.
 */
export function shelfRoom(entries: readonly ShelfEntry[], run: string | null): "free" | "nearly" | "full" {
  // One place is left for the bottle whose photos are being taken when the shelf fills up.
  if (entries.filter((entry) => isKeptEntry(entry, run)).length >= SHELF_MAX_ENTRIES - 1) return "full";
  return entries.length >= SHELF_NEARLY_FULL ? "nearly" : "free";
}

// ── What a run came to ──────────────────────────────────────────────────────────────────────

export interface RunSummary {
  /** Added without a tap and not taken back. */
  added: number;
  alreadyOwned: number;
  addedByHand: number;
  wishlisted: number;
  /** Answered with no: not bought, not wanted, not that shade. */
  notAdded: number;
  undone: number;
  skipped: number;
  waiting: number;
}

export function runSummary(entries: readonly ShelfEntry[], run: string | null): RunSummary {
  const summary: RunSummary = {
    added: 0,
    alreadyOwned: 0,
    addedByHand: 0,
    wishlisted: 0,
    notAdded: 0,
    undone: 0,
    skipped: 0,
    waiting: 0,
  };
  for (const entry of entries) {
    if (run === null || entry.run !== run) continue;
    if (entry.auto === "added") summary.added += 1;
    // First: it keeps `acted` while the user still has a bottle of the same polish, from another scan.
    else if (entry.auto === "undone") summary.undone += 1;
    else if (entry.acted === "wishlisted") summary.wishlisted += 1;
    else if (entry.acted) summary.addedByHand += 1;
    else if (entry.hold?.state === "waiting") summary.waiting += 1;
    else if (entry.hold?.state === "skipped") summary.skipped += 1;
    else if (entry.hold?.reason === "owned") summary.alreadyOwned += 1;
    else summary.notAdded += 1;
  }
  return summary;
}

const SUMMARY_WORDS: Record<keyof RunSummary, string> = {
  added: "added",
  alreadyOwned: "already owned",
  addedByHand: "added by hand",
  wishlisted: "put on the wishlist",
  notAdded: "not added",
  undone: "taken back",
  skipped: "skipped",
  waiting: "still waiting",
};

/** "32 added, 5 already owned, 2 added by hand, 1 skipped"; the added ones are always said. */
export function runSummaryText(summary: RunSummary): string {
  return (Object.keys(SUMMARY_WORDS) as (keyof RunSummary)[])
    .filter((part) => part === "added" || summary[part] > 0)
    .map((part) => `${summary[part]} ${SUMMARY_WORDS[part]}`)
    .join(", ");
}

// ── What is said ────────────────────────────────────────────────────────────────────────────

/** What a bottle is called: its shade, else what was read off it, else its barcode. */
export function entryName(
  entry: Pick<ShelfEntry, "display" | "brand" | "shadeName" | "gtin" | "candidates">,
): string {
  if (entry.display) return entry.display;
  const learned = [entry.brand, entry.shadeName].filter(Boolean).join(" — ");
  if (learned) return learned;
  if (entry.gtin) return `Barcode ${entry.gtin}`;
  return entry.candidates?.length ? `One of ${entry.candidates.length} shades` : "Unnamed scan";
}

export interface RunNotice {
  tone: "added" | "held" | "error";
  text: string;
  /** The entry its Undo takes back. */
  undoKey?: string;
  /** Its own number, so that the same words twice are announced twice. */
  seq?: number;
}

export function addedNotice(entry: ShelfEntry): RunNotice {
  // Added without a question, so what it resembles is said here, beside Undo (#1041).
  const similar = similarText(entry.similarCount);
  const text = `Added ${spokenName(entryName(entry))}${similar ? `. ${similar}` : ""}`;
  return { tone: "added", text, undoKey: entry.key };
}

export function heldNotice(entry: ShelfEntry): RunNotice {
  const reason = entry.hold ? `: ${HOLD_COPY[entry.hold.reason]}` : "";
  const name = entry.display || entry.brand || entry.shadeName ? spokenName(entryName(entry)) : "This bottle";
  return { tone: "held", text: `${name} waits for you${reason}` };
}

/** "3:42 PM", in the reader's own way of writing a time. */
export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
