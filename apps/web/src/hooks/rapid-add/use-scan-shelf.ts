"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { finalizeCapture, getCurrentUserId, getPolishDupeHints, getPolish, takeBackCaptureSave, updatePolish } from "@/lib/api";
import { trackEvent } from "@/lib/telemetry";
import { readStickyHints, safeLocalStorage } from "@/lib/sticky-hints-store";
import { safeSessionStorage } from "@/lib/add-guard";
import {
  actionFailureMessage,
  withTimeout,
  MATCH_REQUEST_TIMEOUT_MS,
  QUICK_REQUEST_TIMEOUT_MS,
} from "@/lib/rapid-add-flow";
import {
  EMPTY_SHELF,
  manualSaveNotice,
  readShelf,
  safeShelfStorage,
  shelfActionEvent,
  shelfDupeFromHint,
  shelfQuantity,
  shelfEntryFromVerdict,
  shelfNeedsDupeCheck,
  shelfReducer,
  shelfStartsEntry,
  shelfStorageKey,
  takeManualSave,
  writeShelf,
  type ShelfEntry,
  type ShelfTelemetryAction,
} from "@/lib/rapid-add-shelf";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";

/** The shelf: every result so far, kept for the user across visits, with its quick actions. */
export function useScanShelf(scan: BottleScan) {
  const {
    session,
    stickyUserRef,
    setStickyHints,
    setNotice,
    setLateFailure,
    loadSnapshot,
    dupeCheckedRef,
    shelfSavedRef,
  } = scan;

  // Shelf mode: verdicts across scans, in localStorage per user (7-day expiry, wiped on sign-out).
  const [shelf, dispatchShelf] = useReducer(shelfReducer, EMPTY_SHELF);
  const [shelfKey, setShelfKey] = useState<string | null>(null);
  const [shelfPendingKey, setShelfPendingKey] = useState<string | null>(null);
  const [shelfError, setShelfError] = useState<string | null>(null);
  /** Bottle count a shelf action is setting, by entry: a retry sets the same one, never one more. */
  const shelfTargetRef = useRef(new Map<string, number>());
  const shelfRef = useRef(shelf);
  useEffect(() => {
    shelfRef.current = shelf;
  });

  useEffect(() => {
    let cancelled = false;
    void withTimeout(getCurrentUserId(), QUICK_REQUEST_TIMEOUT_MS)
      .catch(() => null)
      .then((userId) => {
        if (cancelled) return;
        const user = userId === null ? null : String(userId);
        const key = shelfStorageKey(user);
        dispatchShelf({ type: "hydrated", entries: readShelf(safeShelfStorage(), key) });
        // Back from the manual form: say what it saved, and put it on the shelf (#786).
        const saved = takeManualSave(safeSessionStorage());
        if (saved) {
          dispatchShelf({ type: "manual_saved", save: saved });
          setNotice(manualSaveNotice(saved));
        }
        setShelfKey(key);
        stickyUserRef.current = user;
        setStickyHints(readStickyHints(safeLocalStorage(), user), false);
      });
    return () => {
      cancelled = true;
    };
  }, [setNotice, setStickyHints, stickyUserRef]);
  useEffect(() => {
    if (shelfKey) writeShelf(safeShelfStorage(), shelfKey, shelf.entries);
  }, [shelf.entries, shelfKey]);

  // Another tab's change is taken over, so that this one's next save does not write its bottles away.
  useEffect(() => {
    if (!shelfKey) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === shelfKey) dispatchShelf({ type: "synced", entries: readShelf(safeShelfStorage(), shelfKey) });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [shelfKey]);

  const trackShelf = useCallback((action: ShelfTelemetryAction, entry?: ShelfEntry) => {
    const event = shelfActionEvent(action, shelfRef.current.entries.length, entry?.verdict);
    trackEvent(event.name, event.properties);
  }, []);

  /** Near-dupe check for a new catalog shade; failures leave it "New". */
  const checkShelfDupe = useCallback((entry: ShelfEntry) => {
    if (!entry.shadeId || !shelfNeedsDupeCheck(entry)) return;
    const shadeId = entry.shadeId;
    void getPolishDupeHints([shadeId]).then(
      (res) => {
        const dupe = shelfDupeFromHint(res.results[shadeId]);
        if (dupe) dispatchShelf({ type: "dupe_resolved", key: entry.key, dupe });
      },
      () => undefined,
    );
  }, []);

  // Every verdict lands on the shelf: the first of a scan adds (or re-flags) an entry, later
  // ones (Add / ♡ / undo on the card, a label photo after an unknown barcode) update it.
  useEffect(() => {
    if (!session.verdict || !shelfKey) return;
    const entry = shelfEntryFromVerdict(session.verdict, {
      captureId: session.captureId,
      now: Date.now(),
      quantityRestored: session.quantityRestored,
    });
    if (!entry) return;
    const current = shelfRef.current;
    const starts = shelfStartsEntry(current);
    const repeat = starts && current.entries.some((e) => e.key === entry.key);
    dispatchShelf({
      type: "verdict",
      entry,
      clearActed: session.verdict.kind === "owned" && session.quantityRestored,
    });
    if (repeat) trackShelf("repeat_scan", entry);
    else if (starts && !(entry.shadeId && dupeCheckedRef.current.has(entry.shadeId))) checkShelfDupe(entry);
  }, [session.verdict, session.quantityRestored, session.captureId, shelfKey, trackShelf, checkShelfDupe, dupeCheckedRef]);

  /**
   * Saves what a quick action says. False when it did not; the shelf's error line says why. An entry
   * of an inventory run names its save and keeps the name (`ShelfAttempt`, #533).
   */
  async function handleShelfAction(entry: ShelfEntry, action: "add" | "wishlist" | "bought_another"): Promise<boolean> {
    setShelfPendingKey(entry.key);
    if (entry.shadeId) shelfSavedRef.current.add(entry.shadeId);
    setShelfError(null);
    setLateFailure(null);
    trackShelf(action, entry);
    const captureId = entry.captureId ?? undefined;
    const inRun = entry.run !== undefined && captureId !== undefined;
    const status = action === "wishlist" ? "wishlist" : "owned";
    try {
      const tried = inRun && entry.attempt?.status === status ? entry.attempt : undefined;
      if (inRun && entry.attempt && !tried) {
        const { result } = await withTimeout(takeBackCaptureSave(captureId, entry.attempt.id), QUICK_REQUEST_TIMEOUT_MS);
        if (result === "kept") {
          dispatchShelf({ type: "acted", key: entry.key, acted: entry.attempt.status === "owned" ? "added" : "wishlisted" });
          setShelfError("Your last answer was saved after all, and the polish has changed since, so it stays as it is.");
          return false;
        }
      }
      /** The name of this save, on the shelf before it is sent. */
      const nameSave = (quantity: number): string | undefined => {
        if (!inRun) return undefined;
        const attempt = { id: tried?.id ?? crypto.randomUUID(), status, quantity } as const;
        dispatchShelf({ type: "attempt", key: entry.key, attempt });
        return attempt.id;
      };
      if (entry.shadeId) {
        // The entry can be days old: act on the polish as it is now.
        const current = await withTimeout(getPolish(entry.shadeId), QUICK_REQUEST_TIMEOUT_MS);
        if (action === "wishlist") {
          if (current.status === "owned") {
            setShelfError("You own this one now, so it stays in your collection.");
            return false;
          }
          const saveId = nameSave(0);
          await withTimeout(
            updatePolish(entry.shadeId, { status, captureId, ...(saveId ? { saveId } : {}) }),
            QUICK_REQUEST_TIMEOUT_MS,
          );
          dispatchShelf({ type: "acted", key: entry.key, acted: "wishlisted" });
        } else {
          const target = tried?.quantity ?? shelfTargetRef.current.get(entry.key);
          const quantity =
            target === undefined ? shelfQuantity(current, action) : Math.max(target, shelfQuantity(current, "add"));
          const saveId = nameSave(quantity);
          if (!inRun) shelfTargetRef.current.set(entry.key, quantity);
          const updated = await withTimeout(
            updatePolish(entry.shadeId, { status, quantity, captureId, ...(saveId ? { saveId } : {}) }),
            QUICK_REQUEST_TIMEOUT_MS,
          );
          shelfTargetRef.current.delete(entry.key);
          dispatchShelf({
            type: "acted",
            key: entry.key,
            acted: action === "add" ? "added" : "bought_another",
            quantity: updated.quantity ?? quantity,
          });
        }
      } else if (action !== "wishlist" && captureId) {
        // A barcode SKU without a shade: only its capture session can add it, once however often it is asked.
        nameSave(1);
        const res = await withTimeout(finalizeCapture(captureId), MATCH_REQUEST_TIMEOUT_MS);
        if (res.status !== "matched") throw new Error("That scan needs another look. Scan it again.");
        dispatchShelf({ type: "acted", key: entry.key, acted: action === "add" ? "added" : "bought_another" });
      } else {
        setShelfError("This one can't be saved from here. Scan it again, or type it in.");
        return false;
      }
      // Keep the ownership snapshot right for the next label scan.
      void loadSnapshot();
      return true;
    } catch (error) {
      // The entry's buttons stay enabled, so tapping the same one again retries.
      setShelfError(actionFailureMessage(action, error));
      return false;
    } finally {
      setShelfPendingKey(null);
    }
  }

  /** `run`: the inventory run in progress, whose bottles can still be undone. */
  function handleClearShelf(run: string | null = null) {
    trackShelf("clear");
    dispatchShelf({ type: "cleared", run });
    setShelfError(null);
  }

  return {
    shelf,
    shelfRef,
    shelfKey,
    dispatchShelf,
    shelfPendingKey,
    shelfError,
    setShelfError,
    trackShelf,
    handleShelfAction,
    handleClearShelf,
  };
}

export type ScanShelf = ReturnType<typeof useScanShelf>;
