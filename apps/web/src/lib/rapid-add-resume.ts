/**
 * A Rapid Add scan that survives a reload, Back, a locked phone or an app switch: which scan was
 * open and what was photographed. The photos themselves are on the server, so only ids, sides and
 * read text are kept, never an image. Per user in localStorage, like the shelf, and cleared with it.
 */
import {
  parseBottleSurface,
  type BottleSurface,
  type CaptureReadSummary,
  type CaptureStatusResponse,
} from "swatchwatch-shared";
import type { ScannedBarcode } from "./barcode-scan";

export const SCAN_STORAGE_PREFIX = "swatchwatch.rapid-add.scan";

/** An older scan is another bottle by now: it is not brought back, and the page says so. */
export const SCAN_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Past this nobody remembers the scan, so it goes without a word. */
const SCAN_FORGET_MS = 24 * 60 * 60 * 1000;

export interface StoredScan {
  /** Null when the page went away before the server had answered the first request. */
  captureId: string | null;
  /** Sides photographed, sent or not; a photo that failed is not in it. */
  photos: BottleSurface[];
  skipped: BottleSurface[];
  barcode: ScannedBarcode | null;
  readSoFar: CaptureReadSummary | null;
  savedAt: number;
}

export type ScanStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export function scanStorageKey(userId: string | null | undefined): string {
  return userId ? `${SCAN_STORAGE_PREFIX}:${userId}` : SCAN_STORAGE_PREFIX;
}

const isScanKey = (key: string | null): key is string =>
  key !== null && (key === SCAN_STORAGE_PREFIX || key.startsWith(`${SCAN_STORAGE_PREFIX}:`));

function scanKeys(store: ScanStore): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (isScanKey(key)) keys.push(key);
  }
  return keys;
}

/** Whether any scan is stored: known before the user is, so the page can hold the camera back for it. */
export function hasStoredScan(store: ScanStore | null | undefined): boolean {
  try {
    return store ? scanKeys(store).length > 0 : false;
  } catch {
    return false;
  }
}

function surfaces(value: unknown): BottleSurface[] {
  return Array.isArray(value) ? value.map(parseBottleSurface).filter((s): s is BottleSurface => s !== null) : [];
}

/** For the page's first render in the browser. */
export function mayResumeScan(): boolean {
  try {
    return typeof window !== "undefined" && hasStoredScan(window.localStorage);
  } catch {
    return false;
  }
}

export function readStoredScan(store: ScanStore | null | undefined, key: string): StoredScan | null {
  try {
    const raw: unknown = JSON.parse(store?.getItem(key) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const scan = raw as Partial<StoredScan>;
    if (typeof scan.savedAt !== "number") return null;
    return {
      captureId: typeof scan.captureId === "string" ? scan.captureId : null,
      photos: surfaces(scan.photos),
      skipped: surfaces(scan.skipped),
      barcode: scan.barcode && typeof scan.barcode.gtin === "string" ? scan.barcode : null,
      readSoFar: scan.readSoFar ?? null,
      savedAt: scan.savedAt,
    };
  } catch {
    return null;
  }
}

/** Store the open scan, or with null forget it. Blocked or full storage: the scan just does not survive a reload. */
export function writeStoredScan(store: ScanStore | null | undefined, key: string, scan: StoredScan | null): void {
  try {
    if (scan) store?.setItem(key, JSON.stringify(scan));
    else store?.removeItem(key);
  } catch {
    // Nothing to do about it.
  }
}

export function clearStoredScans(store: ScanStore | null | undefined): void {
  try {
    if (store) for (const key of scanKeys(store)) store.removeItem(key);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

export const RESUME_COPY = {
  resumed: "Picked up where you left off.",
  photoLost: "Picked up where you left off. Your last photo didn't arrive, so take that side again.",
  saved: "Your last bottle was saved.",
  gone: "We couldn't bring back your last scan. Start again with the front of the bottle.",
  tooOld: "Your last scan was a while ago. Start again with the front of the bottle.",
} as const;

export type ResumePlan =
  | { kind: "restore"; status: CaptureStatusResponse; photos: BottleSurface[]; text: string }
  /** A photo that was on its way may still be being read: ask again in a moment. */
  | { kind: "wait" }
  | { kind: "drop"; text: string | null };

/** Before the server is asked: whether a stored scan is worth asking about. */
export function planStoredScan(scan: StoredScan, now: number): { ask: true } | { ask: false; text: string | null } {
  const age = now - scan.savedAt;
  if (age > SCAN_FORGET_MS) return { ask: false, text: null };
  if (age > SCAN_MAX_AGE_MS) return { ask: false, text: RESUME_COPY.tooOld };
  if (!scan.captureId) return { ask: false, text: RESUME_COPY.gone };
  return { ask: true };
}

/** What the server's answer makes of a stored scan. `lastTry`: do not wait for a photo any longer. */
export function planResume(scan: StoredScan, status: CaptureStatusResponse, lastTry: boolean): ResumePlan {
  if (status.outcome === "added" || status.outcome === "wishlisted" || status.status === "matched") {
    return { kind: "drop", text: RESUME_COPY.saved };
  }
  if (status.status === "cancelled" || status.outcome === "abandoned" || status.nextFrame === undefined) {
    return { kind: "drop", text: RESUME_COPY.gone };
  }
  const photos = status.photographed ?? [];
  const missing = scan.photos.some((surface) => !photos.includes(surface));
  if (missing && !lastTry) return { kind: "wait" };
  return { kind: "restore", status, photos, text: missing ? RESUME_COPY.photoLost : RESUME_COPY.resumed };
}
