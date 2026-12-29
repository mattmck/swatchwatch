"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CaptureAutoAddResponse, StoragePlaceRef } from "swatchwatch-shared";
import { autoAddCapture, undoAutoAddCapture } from "@/lib/api";
import { holdReasonForExisting, planInventoryMode, spokenName } from "@/lib/inventory-mode";
import {
  addedNotice,
  checkFailedEntry,
  entryName,
  heldNotice,
  INVENTORY_MODE_OFF,
  inventoryModeKeyOfShelf,
  readInventoryMode,
  runEntry,
  runSummary,
  shelfRoom,
  waitingEntries,
  writeInventoryMode,
  type InventoryModeRecord,
  type RunNotice,
} from "@/lib/inventory-run";
import { failureReason, QUICK_REQUEST_TIMEOUT_MS, withTimeout } from "@/lib/rapid-add-flow";
import { shelfStorageKey, waitingTwin, type ShelfEntry } from "@/lib/rapid-add-shelf";
import { runPlace } from "@/lib/run-place";
import { speak } from "@/lib/speak";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { trackEvent } from "@/lib/telemetry";
import { useUserFeatures } from "@/lib/use-user-features";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";
import type { ScanPhotos } from "@/hooks/rapid-add/use-scan-photos";
import type { ScanShelf } from "@/hooks/rapid-add/use-scan-shelf";
import type { VerdictActions } from "@/hooks/rapid-add/use-verdict-actions";

export type UndoVia = "notice" | "shelf" | "summary";

const FLASH_TONE = { added: "success", held: "info", error: "warning" } as const;

/** Sent again once: the server adds one bottle per scan however often it is asked. A refusal is final. */
async function autoAddTwice(captureId: string, shadeId: string, to: StoragePlaceRef | undefined): Promise<CaptureAutoAddResponse> {
  const send = () =>
    withTimeout(
      runPlace.save((place) => autoAddCapture(captureId, { shadeId, ...place }), { to: to ?? null }),
      QUICK_REQUEST_TIMEOUT_MS,
    );
  try {
    return await send();
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if (status !== undefined && status < 500) throw error;
    return send();
  }
}

/**
 * Inventory mode (#533): while it is on, `scan.runRef` takes each result instead of the verdict card.
 * A bottle we are sure about is added without a tap; everything else waits on the shelf. The next
 * bottle starts at once either way.
 *
 * It exists only with the feature on, for the guided sequence (whose check adds nothing by itself),
 * and once it is known whose shelf this is: on the shared shelf the bottles that wait would be out of
 * sight as soon as the user is known again.
 */
export function useInventoryRun(scan: BottleScan, photos: ScanPhotos, scanShelf: ScanShelf, actions: VerdictActions) {
  const { captureMode, bottleSequence, sessionRef, scanPlaceRef, framesRef, runRef, frameLimit, setFrameLimit, setCameraFlash } = scan;
  const { shelf, shelfRef, shelfKey, dispatchShelf, setShelfError } = scanShelf;
  const features = useUserFeatures();
  const available = features.inventoryMode && captureMode.ready && bottleSequence && shelfKey !== null && shelfKey !== shelfStorageKey(null);

  const storageKey = shelfKey && inventoryModeKeyOfShelf(shelfKey);
  const stored = useMemo(
    () => (storageKey ? readInventoryMode(safeLocalStorage(), storageKey) : INVENTORY_MODE_OFF),
    [storageKey],
  );
  const [changed, setChanged] = useState<InventoryModeRecord | null>(null);
  const record = changed ?? stored;
  const on = available && record.on;
  const { run, aloud } = record;

  const [notice, setNotice] = useState<RunNotice | null>(null);
  const noticeSeqRef = useRef(0);
  /** Numbered, so that a screen reader is told again when two bottles come to the same words. */
  function showNotice(next: RunNotice | null) {
    noticeSeqRef.current += 1;
    setNotice(next && { ...next, seq: noticeSeqRef.current });
  }
  /** The bottle just dealt with may still be in the hand: the next photo waits until it has left. */
  const [nextBottle, setNextBottle] = useState(false);
  const [undoingKey, setUndoingKey] = useState<string | null>(null);
  /** Bottles whose add is on its way: not waiting for anybody yet. */
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  const waiting = waitingEntries(shelf.entries, saving);
  const room = on ? shelfRoom(shelf.entries, run) : "free";
  /** The hour's photos are used up. The photo that was refused is kept, and sent again by `carryOn`. */
  const limited = on && frameLimit !== null;
  const [limitPassed, setLimitPassed] = useState<number | null>(null);
  useEffect(() => {
    if (!frameLimit) return;
    const timer = setTimeout(() => setLimitPassed(frameLimit.until), Math.max(0, frameLimit.until - Date.now()));
    return () => clearTimeout(timer);
  }, [frameLimit]);

  /** Ahead of the render: a result can follow an Undo in the same moment. */
  const recordRef = useRef(record);
  useEffect(() => {
    recordRef.current = record;
  });
  function change(part: Partial<InventoryModeRecord>) {
    const next = { ...recordRef.current, ...part };
    recordRef.current = next;
    setChanged(next);
    if (storageKey) writeInventoryMode(safeLocalStorage(), storageKey, next);
  }

  function switchMode(next: boolean) {
    showNotice(null);
    scan.setNotice(null);
    change({ on: next, run: recordRef.current.run ?? crypto.randomUUID() });
  }

  /** The run a result belongs to; one that was ended by a sign-out starts again here. */
  function currentRun(): string {
    const next = recordRef.current.run ?? crypto.randomUUID();
    if (!recordRef.current.run) change({ run: next, undone: [] });
    return next;
  }

  /** The user said no to this shade: whatever the reader says, this run does not add it by itself again. */
  function neverAdd(shadeId: string | undefined) {
    const { undone } = recordRef.current;
    if (shadeId && !undone.includes(shadeId)) change({ undone: [...undone, shadeId] });
  }

  function announce(next: RunNotice) {
    showNotice(next);
    setCameraFlash({ tone: FLASH_TONE[next.tone], text: next.text, quiet: true });
    if (aloud) speak(next.text);
  }

  function setSavingKey(key: string, isSaving: boolean) {
    setSaving((current) => {
      const next = new Set(current);
      if (isSaving) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  /** What the telemetry of a result says about its scan. */
  const scanFacts = () => ({
    barcodeEngine: sessionRef.current.barcode?.engine ?? null,
    frames: framesRef.current.length,
  });

  /** Where this bottle came from. A scan brought back after a reload has no photo of its own: where the run is. */
  const scannedAt = () => (scanPlaceRef.current === undefined ? runPlace.get() : scanPlaceRef.current);

  function hold(entry: ShelfEntry, facts: ReturnType<typeof scanFacts>) {
    const again = waitingTwin(shelfRef.current.entries, entry);
    dispatchShelf({ type: "run_result", entry });
    announce(again ? { tone: "held", text: `${spokenName(entryName(entry))} is waiting for you already` } : heldNotice(entry));
    trackEvent("rapid_add.inventory_held", { reason: entry.hold?.reason ?? null, ...facts });
  }

  async function addAutomatically(entry: ShelfEntry, shadeId: string, facts: ReturnType<typeof scanFacts>) {
    const { key } = entry;
    setSavingKey(key, true);
    dispatchShelf({ type: "run_result", entry });
    setCameraFlash({ tone: "info", text: `Adding ${spokenName(entryName(entry))}…`, quiet: true });
    let answer: CaptureAutoAddResponse | null = null;
    try {
      answer = await autoAddTwice(entry.captureId as string, shadeId, entry.place);
    } catch {
      // It waits as "didn't go through"; whether it did is found out when it is answered.
    }
    setSavingKey(key, false);
    if (answer?.result === "added") {
      dispatchShelf({ type: "auto_added", key });
      announce(addedNotice(entry));
      trackEvent("rapid_add.inventory_auto_added", facts);
      return;
    }
    const reason = answer ? holdReasonForExisting(answer.status) : "save_failed";
    dispatchShelf({ type: "held", key, reason, quantity: answer?.quantity });
    announce(heldNotice({ ...entry, hold: { reason, state: "waiting" } }));
    trackEvent("rapid_add.inventory_held", { reason, ...facts });
  }

  useEffect(() => {
    runRef.current =
      on
        ? {
            result: (verdict, check, { dupesChecked }) => {
              const { captureId, barcode } = sessionRef.current;
              if (!captureId) return;
              const facts = scanFacts();
              const plan = planInventoryMode(verdict, {
                dupesChecked,
                brandConflict: Boolean(check.brandConflict),
                undoneShades: recordRef.current.undone,
              });
              const reason = plan.action === "add" ? "save_failed" : plan.reason;
              const entry = runEntry(verdict, {
                captureId,
                run: currentRun(),
                now: Date.now(),
                reason,
                readSoFar: check.readSoFar,
                brandConflict: check.brandConflict,
                place: scannedAt(),
              });
              setNextBottle(true);
              actions.leaveBottle(barcode);
              if (plan.action === "add") void addAutomatically(entry, plan.shadeId, facts);
              else hold(entry, facts);
            },
            checkFailed: () => {
              const { captureId, barcode } = sessionRef.current;
              if (!captureId) return;
              const facts = scanFacts();
              const entry = checkFailedEntry({ captureId, run: currentRun(), now: Date.now(), readSoFar: scan.readSoFar, place: scannedAt() });
              setNextBottle(true);
              actions.leaveBottle(barcode);
              hold(entry, facts);
            },
          }
        : null;
  });

  /** Takes an automatic add back. The server removes the row that add made and nothing else. True when it did. */
  async function undo(entry: ShelfEntry, via: UndoVia): Promise<boolean> {
    if (!entry.captureId || undoingKey === entry.key) return false;
    // At once, not when it is done: the same bottle can be scanned again meanwhile.
    neverAdd(entry.shadeId);
    const name = spokenName(entryName(entry));
    // Said where the button is: the shelf can be far below the camera.
    const say = (next: RunNotice) => (via === "shelf" && next.tone === "error" ? setShelfError(next.text) : showNotice(next));
    setUndoingKey(entry.key);
    setShelfError(null);
    try {
      const { result, quantity } = await withTimeout(undoAutoAddCapture(entry.captureId), QUICK_REQUEST_TIMEOUT_MS);
      if (result === "kept") {
        say({ tone: "error", text: `You've changed ${name} since, so it stays in your collection.` });
        return false;
      }
      if (result === "nothing") {
        dispatchShelf({ type: "auto_disowned", key: entry.key });
        say({ tone: "error", text: `This scan didn't add ${name}, so it stays as it is.` });
        return false;
      }
      dispatchShelf({ type: "auto_undone", key: entry.key, quantity });
      say({ tone: "held", text: quantity ? `Took back one ${name}. You still have ${quantity}.` : `Took back ${name}` });
      trackEvent("rapid_add.inventory_undone", { via, result });
      return true;
    } catch (error) {
      say({ tone: "error", text: `Couldn't take back ${name}: ${failureReason(error)}. Try Undo again.`, undoKey: entry.key });
      return false;
    } finally {
      setUndoingKey((current) => (current === entry.key ? null : current));
    }
  }

  /** The wait is over: the photo that was refused goes first. */
  function carryOn() {
    setFrameLimit(null);
    photos.handleRetryFailedFrames();
  }

  // Switched off (or taken away) after the wait was over: nobody is asked to tap any more, and the
  // photo's own timer has passed (`use-scan-photos.ts`), so it goes now.
  const carryOnRef = useRef(carryOn);
  useEffect(() => {
    carryOnRef.current = carryOn;
  });
  const wasOnRef = useRef(on);
  useEffect(() => {
    const ended = wasOnRef.current && !on;
    wasOnRef.current = on;
    if (ended && frameLimit && frameLimit.until <= Date.now()) carryOnRef.current();
  }, [on, frameLimit]);

  /** The run is over; the next bottle starts another. */
  function finishRun() {
    showNotice(null);
    change({ run: crypto.randomUUID(), undone: [] });
  }

  return {
    available,
    on,
    switchMode,
    aloud,
    setAloud: (next: boolean) => change({ aloud: next }),
    run,
    summary: runSummary(shelf.entries, run),
    waiting,
    saving,
    notice,
    undo,
    neverAdd,
    undoingKey,
    room,
    /** No photo is taken: the hour's photos are used up, or the shelf has no room for another bottle. */
    paused: limited || room === "full",
    limit: limited ? { until: frameLimit.until, passed: limitPassed === frameLimit.until } : null,
    nextBottle: on && nextBottle,
    carryOn,
    finishRun,
  };
}

export type InventoryRun = ReturnType<typeof useInventoryRun>;
