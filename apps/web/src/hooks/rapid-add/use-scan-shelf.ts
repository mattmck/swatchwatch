"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { canHavePlace } from "swatchwatch-shared";
import { finalizeCapture, getCurrentUserId, getPolishDupeHints, getPolish, takeBackCaptureSave, updatePolish } from "@/lib/api";
import { runPlace } from "@/lib/run-place";
import { changeFreshPolish } from "@/lib/fresh-row";
import { notifyPolishChanged } from "@/lib/polish-changes";
import { undoCaptureSave } from "@/lib/rapid-add-api";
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
  isUuid,
  manualSaveNotice,
  readShelf,
  safeShelfStorage,
  shelfActionEvent,
  shelfDupeFromHint,
  similarCountFromHint,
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
import { undoneText } from "@/lib/bottle-rapid-add";
import { bottlesText } from "@/lib/inventory-status";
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
  /** What the last action on an entry came to, said in its row. */
  const [shelfNote, setShelfNote] = useState<{ key: string; text: string } | null>(null);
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
        const hint = res.results[shadeId];
        const dupe = shelfDupeFromHint(hint);
        const similarCount = similarCountFromHint(hint);
        if (dupe || similarCount) dispatchShelf({ type: "dupe_resolved", key: entry.key, dupe, similarCount });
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
    const repeat = starts && current.entries.some((e) => e.key === entry.key && e.captureId !== entry.captureId);
    dispatchShelf({
      type: "verdict",
      entry,
      clearActed: session.verdict.kind === "owned" && session.quantityRestored,
    });
    if (repeat) trackShelf("repeat_scan", entry);
    else if (starts && !(entry.shadeId && dupeCheckedRef.current.has(entry.shadeId))) checkShelfDupe(entry);
  }, [session.verdict, session.quantityRestored, session.captureId, shelfKey, trackShelf, checkShelfDupe, dupeCheckedRef]);

  /**
   * A bottle that waited since a run goes where the run was when it was scanned: by now it can be at the next
   * bin (#1117). Any other goes where the page says at the tap.
   */
  const goesTo = (entry: ShelfEntry) => (entry.run === undefined ? {} : { to: entry.place ?? null });

  /**
   * The save of an entry whose scan the server knows. It is named, and the name is on the shelf before
   * it is sent: the server writes a named save once, counts from the polish as it is then, and can
   * take it back. False with a message when nothing was saved, or not what was asked.
   */
  async function saveNamed(
    entry: ShelfEntry & { captureId: string },
    action: "add" | "wishlist" | "bought_another",
  ): Promise<boolean> {
    const { key, captureId, shadeId, attempt: last } = entry;
    const status = action === "wishlist" ? "wishlist" : "owned";
    if (!shadeId && status === "wishlist") {
      setShelfError("This one can't go on the wishlist. Scan it again, or type it in.");
      return false;
    }
    if (last && last.status !== status) {
      const { result } = await withTimeout(takeBackCaptureSave(captureId, last.id), QUICK_REQUEST_TIMEOUT_MS);
      if (result === "kept") {
        dispatchShelf({ type: "acted", key, acted: last.status === "owned" ? "added" : "wishlisted" });
        setShelfError("Your last answer was saved after all, and the polish has changed since, so it stays as it is.");
        return false;
      }
    }
    const saveId = last?.status === status ? last.id : crypto.randomUUID();
    dispatchShelf({ type: "attempt", key, attempt: { id: saveId, status } });
    const acted = action === "add" ? "added" : action === "wishlist" ? "wishlisted" : "bought_another";
    if (!shadeId) {
      // A barcode product without a shade: its scan saves it, once however often it is asked.
      const res = await withTimeout(
        runPlace.save((place) => finalizeCapture(captureId, place), goesTo(entry)),
        MATCH_REQUEST_TIMEOUT_MS,
      );
      if (res.status !== "matched") throw new Error("That scan needs another look. Scan it again.");
      dispatchShelf({ type: "acted", key, acted });
      return true;
    }
    const updated = await withTimeout(
      runPlace.save(
        (place) =>
          updatePolish(shadeId, { status, captureId, saveId, ...(action === "bought_another" ? { addBottle: true } : action === "add" ? place : {}) }),
        goesTo(entry),
      ),
      QUICK_REQUEST_TIMEOUT_MS,
    );
    if (action === "wishlist" && updated.status === "owned") {
      // The API keeps an owned polish owned, whatever a scan's Wishlist asks (#851).
      dispatchShelf({ type: "acted", key, acted: "added", quantity: updated.quantity });
      notifyPolishChanged(updated);
      setShelfError("You own this one now, so it stays in your collection.");
      return false;
    }
    dispatchShelf({ type: "acted", key, acted, quantity: status === "owned" ? updated.quantity : undefined });
    // The same bottle's card can be open above the shelf.
    notifyPolishChanged(updated);
    if (action === "bought_another") setShelfNote({ key, text: `You now have ${bottlesText(updated) ?? "1 bottle"}.` });
    return true;
  }

  /** Saves what a quick action says. False when it did not; the shelf's error line says why. */
  async function handleShelfAction(entry: ShelfEntry, action: "add" | "wishlist" | "bought_another"): Promise<boolean> {
    setShelfPendingKey(entry.key);
    if (entry.shadeId) shelfSavedRef.current.add(entry.shadeId);
    setShelfError(null);
    setShelfNote(null);
    setLateFailure(null);
    // The saved line's Undo is for the save before this one.
    setNotice((current) => (current?.captureId && current.captureId === entry.captureId ? { ...current, captureId: undefined } : current));
    trackShelf(action, entry);
    const captureId = entry.captureId ?? undefined;
    try {
      if (isUuid(captureId) && (entry.shadeId || entry.run !== undefined)) {
        if (!(await saveNamed({ ...entry, captureId }, action))) return false;
      } else if (entry.shadeId) {
        // No scan to count by. The entry can be days old: act on the polish as it is now.
        const shown = await withTimeout(getPolish(entry.shadeId), QUICK_REQUEST_TIMEOUT_MS);
        if (action === "wishlist" && shown.status === "owned") {
          setShelfError("You own this one now, so it stays in your collection.");
          return false;
        }
        const updated = await withTimeout(
          runPlace.save((place) =>
            changeFreshPolish(shown, (now) => ({
              method: "update",
              body:
                action === "wishlist"
                  ? { status: "wishlist" }
                  : // No scan here, so it is this page that leaves a polish the user has where it is.
                    { status: "owned", quantity: shelfQuantity(now, action), ...(canHavePlace(now.status) ? {} : place) },
            })),
          ),
          QUICK_REQUEST_TIMEOUT_MS,
        );
        dispatchShelf({
          type: "acted",
          key: entry.key,
          acted: action === "add" ? "added" : action === "wishlist" ? "wishlisted" : "bought_another",
          quantity: action === "wishlist" ? undefined : updated.quantity,
        });
        notifyPolishChanged(updated);
      } else if (action === "add" && captureId) {
        // A barcode SKU without a shade: only its capture session can add it.
        const res = await withTimeout(runPlace.save((place) => finalizeCapture(captureId, place)), MATCH_REQUEST_TIMEOUT_MS);
        if (res.status !== "matched") throw new Error("That scan needs another look. Scan it again.");
        dispatchShelf({ type: "acted", key: entry.key, acted: "added" });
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

  /**
   * Take back the bottle "I bought another" counted, also after a reload: the server knows it by its scan.
   * It takes one bottle off what there is now, once, so a repeat after a lost answer changes nothing more.
   */
  async function handleShelfUndo(entry: ShelfEntry): Promise<void> {
    if (!entry.captureId) return;
    setShelfPendingKey(entry.key);
    setShelfError(null);
    setShelfNote(null);
    trackShelf("undo", entry);
    try {
      const { captureId } = entry;
      const undone = await withTimeout(undoCaptureSave(captureId, { takeOneBottle: true, pendingSaveId: entry.attempt?.id }), QUICK_REQUEST_TIMEOUT_MS);
      const { restored, shadeDeleted } = undone;
      dispatchShelf({ type: "undone", captureId, restored, shadeDeleted });
      setShelfNote({ key: entry.key, text: undoneText(restored) });
      if (entry.shadeId && !shadeDeleted) {
        void getPolish(entry.shadeId).then(notifyPolishChanged, () => undefined);
      }
      void loadSnapshot();
    } catch (error) {
      if ((error as { status?: unknown }).status === 409 && error instanceof Error) {
        // Changed since, or not a save the server can take back: trying again cannot work.
        dispatchShelf({ type: "undo_refused", key: entry.key });
        setShelfError(error.message);
      } else {
        setShelfError(actionFailureMessage("undo", error));
      }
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
    shelfNote,
    trackShelf,
    handleShelfAction,
    handleShelfUndo,
    handleClearShelf,
  };
}

export type ScanShelf = ReturnType<typeof useScanShelf>;
