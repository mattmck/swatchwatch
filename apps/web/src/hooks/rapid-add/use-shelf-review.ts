"use client";

import { useRef, useState } from "react";
import {
  createPolishRequestFromCard,
  resolveDisplayHex,
  type CreateCardEdits,
} from "swatchwatch-shared";
import {
  autoAddCapture,
  checkCapture,
  createPolish,
  dismissCapture,
  getCaptureStatus,
  getPolish,
  getPolishDupeHints,
  takeBackCaptureSave,
  undoAutoAddCapture,
} from "@/lib/api";
import { bottleEvidence } from "@/lib/bottle-rapid-add";
import { verdictFromBottleCheck } from "@/lib/capture-verdict";
import { holdReasonForExisting, planInventoryMode } from "@/lib/inventory-mode";
import { noneOfTheseEntry, pickedEntry, runEntry, runSummary, unpickedEntry } from "@/lib/inventory-run";
import { failureReason, MATCH_REQUEST_TIMEOUT_MS, QUICK_REQUEST_TIMEOUT_MS, withTimeout } from "@/lib/rapid-add-flow";
import { shelfDupeFromHint, type ShelfCandidate, type ShelfEntry } from "@/lib/rapid-add-shelf";
import { trackEvent } from "@/lib/telemetry";
import type { InventoryRun } from "@/hooks/rapid-add/use-inventory-run";
import type { ScanShelf } from "@/hooks/rapid-add/use-scan-shelf";

type ReviewStep =
  | { at: "closed" }
  /** `single`: one bottle opened from the shelf; there is no summary after it. */
  | { at: "question"; queue: readonly string[]; index: number; single: boolean }
  | { at: "summary" };

/**
 * The review pass of an inventory run (#533): the bottles that wait, one at a time, then what the run
 * came to. Every answer is kept on the shelf as it is given, so a page closed half way loses nothing:
 * what was not answered still waits.
 */
export function useShelfReview(scanShelf: ScanShelf, inventory: InventoryRun) {
  const { shelf, shelfRef, dispatchShelf, shelfError, setShelfError, handleShelfAction, trackShelf } = scanShelf;
  const [step, setStep] = useState<ReviewStep>({ at: "closed" });
  const [busy, setBusy] = useState(false);
  /** A second tap before the first one's render must not answer the next bottle. */
  const busyRef = useRef(false);

  const currentKey = step.at === "question" ? step.queue[step.index] : null;
  const current = currentKey ? (shelf.entries.find((entry) => entry.key === currentKey) ?? null) : null;

  function reportEnd(finished: boolean) {
    trackEvent("rapid_add.inventory_review_ended", { finished, ...runSummary(shelfRef.current.entries, inventory.run) });
  }

  function start() {
    setShelfError(null);
    const queue = inventory.waiting.map((entry) => entry.key);
    setStep(queue.length > 0 ? { at: "question", queue, index: 0, single: false } : { at: "summary" });
    if (queue.length === 0) reportEnd(true);
  }

  function open(entry: ShelfEntry) {
    setShelfError(null);
    trackShelf("review", entry);
    setStep({ at: "question", queue: [entry.key], index: 0, single: true });
  }

  /** Back to the camera; what was not answered keeps waiting. */
  function close() {
    if (step.at === "question" && !step.single) reportEnd(false);
    setShelfError(null);
    setStep({ at: "closed" });
  }

  function next() {
    setShelfError(null);
    if (step.at !== "question") return;
    if (step.index + 1 < step.queue.length) setStep({ ...step, index: step.index + 1 });
    else if (step.single) setStep({ at: "closed" });
    else {
      setStep({ at: "summary" });
      reportEnd(true);
    }
  }

  /** One answer at a time. `work` says whether the bottle is dealt with; a failure keeps its card up. */
  async function answer(work: () => Promise<boolean>, what: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setShelfError(null);
    try {
      if (await work()) next();
    } catch (error) {
      setShelfError(`${what}: ${failureReason(error)}. Try again.`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function skip(entry: ShelfEntry) {
    if (busyRef.current) return;
    dispatchShelf({ type: "hold_state", key: entry.key, state: "skipped" });
    next();
  }

  /**
   * A save whose answer was lost may have landed. A different answer puts the polish back as it was;
   * the server does that only while nothing else has changed it. False when it stays: the entry then
   * shows what was saved.
   */
  async function takeBackAttempt({ key, attempt, shadeId, captureId }: ShelfEntry): Promise<boolean> {
    if (!attempt || !captureId) return true;
    let stays: boolean;
    if (shadeId) {
      stays = (await withTimeout(takeBackCaptureSave(captureId, attempt.id), QUICK_REQUEST_TIMEOUT_MS)).result === "kept";
    } else {
      // A barcode product without a shade is saved by its scan, which cannot be taken back.
      stays = (await withTimeout(getCaptureStatus(captureId), QUICK_REQUEST_TIMEOUT_MS)).status === "matched";
    }
    if (stays) {
      dispatchShelf({ type: "acted", key, acted: attempt.status === "owned" ? "added" : "wishlisted" });
      setShelfError(
        shadeId
          ? "Your last answer was saved after all, and the polish has changed since, so it stays as it is."
          : "Your last answer was saved after all. You can change it in your collection.",
      );
    }
    return !stays;
  }

  /** Not another bottle, not bought, not wanted. */
  const decline = (entry: ShelfEntry) =>
    answer(async () => {
      if (!(await takeBackAttempt(entry))) return false;
      if (entry.captureId) {
        // Its automatic add may have gone through after all, or still be on its way.
        if (entry.hold?.reason === "save_failed") {
          const { result } = await withTimeout(undoAutoAddCapture(entry.captureId), QUICK_REQUEST_TIMEOUT_MS);
          if (result === "kept") {
            dispatchShelf({ type: "auto_added", key: entry.key });
            setShelfError("It was added after all and you've changed it since, so it stays in your collection.");
            return false;
          }
        }
        void dismissCapture(entry.captureId).catch(() => undefined);
      }
      if (entry.hold?.reason !== "owned" && entry.hold?.reason !== "wishlist") inventory.neverAdd(entry.shadeId);
      dispatchShelf({ type: "hold_state", key: entry.key, state: "done" });
      return true;
    }, "Couldn't save that");

  /**
   * The automatic add that did not go through, asked for again: the server says whether this scan
   * added the polish. Null when it cannot (the feature is off, or the match is gone): a tap adds it.
   */
  async function addAgain(entry: ShelfEntry): Promise<boolean | null> {
    if (!entry.captureId || !entry.shadeId) return null;
    try {
      const answer = await withTimeout(autoAddCapture(entry.captureId, { shadeId: entry.shadeId }), QUICK_REQUEST_TIMEOUT_MS);
      if (answer.result === "added") {
        dispatchShelf({ type: "auto_added", key: entry.key });
        return true;
      }
      const reason = answer.result === "exists" ? holdReasonForExisting(answer.status) : "save_failed";
      if (reason === "save_failed") return null;
      // It came onto the list some other way: that is another question.
      dispatchShelf({ type: "held", key: entry.key, reason, quantity: answer.quantity });
      return false;
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (status === 403 || status === 409) return null;
      throw error;
    }
  }

  /** `handleShelfAction` saves it, marks the entry answered and says what went wrong. */
  const save = (entry: ShelfEntry, action: "add" | "wishlist" | "bought_another") =>
    answer(async () => {
      if (action === "add" && entry.hold?.reason === "save_failed" && !entry.attempt) {
        const added = await addAgain(entry);
        if (added !== null) return added;
      }
      return handleShelfAction(entry, action);
    }, "Couldn't save it");

  const pick = (entry: ShelfEntry, candidate: ShelfCandidate) =>
    answer(async () => {
      const [polish, hints] = await Promise.all([
        withTimeout(getPolish(candidate.shadeId), QUICK_REQUEST_TIMEOUT_MS),
        withTimeout(getPolishDupeHints([candidate.shadeId]), QUICK_REQUEST_TIMEOUT_MS).catch(() => null),
      ]);
      const picked = pickedEntry(entry, candidate, polish, hints?.results[candidate.shadeId]);
      dispatchShelf({ type: "replaced", key: entry.key, entry: picked });
      return false;
    }, "Couldn't open that shade");

  function noneOfThese(entry: ShelfEntry) {
    if (!busyRef.current) dispatchShelf({ type: "replaced", key: entry.key, entry: noneOfTheseEntry(entry) });
  }

  const backToList = (entry: ShelfEntry) =>
    answer(async () => {
      // What stays is on the shelf as saved, and this bottle is settled with it.
      if (await takeBackAttempt(entry)) dispatchShelf({ type: "replaced", key: entry.key, entry: unpickedEntry(entry) });
      return false;
    }, "Couldn't go back");

  /** One scan makes one polish: the server answers a repeat with the first one's (#648). */
  const create = (entry: ShelfEntry, edits: CreateCardEdits, status: "owned" | "wishlist") =>
    answer(async () => {
      if (!entry.card) return false;
      const polish = await withTimeout(
        createPolish({
          ...createPolishRequestFromCard(entry.card, edits, status),
          // The catalog can have it by that name, and they can own it: one more bottle, never a count of one.
          ...(status === "owned" ? { quantity: undefined, addBottle: true } : {}),
        }),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      dispatchShelf({
        type: "replaced",
        key: entry.key,
        entry: {
          ...entry,
          shadeId: String(polish.id),
          display: `${polish.brand} — ${polish.name}`,
          hex: resolveDisplayHex(polish) ?? edits.hex ?? undefined,
          acted: polish.status === "wishlist" ? "wishlisted" : "added",
          quantity: polish.status === "wishlist" ? undefined : (polish.quantity ?? 1),
          hold: { reason: "create", state: "done" },
        },
      });
      return true;
    }, status === "owned" ? "Couldn't add it to your collection" : "Couldn't add it to your wishlist");

  /** The photos were read when they were sent, so the lookup needs none of them again. */
  const lookUpAgain = (entry: ShelfEntry) =>
    answer(async () => {
      if (!entry.captureId || !entry.run) return false;
      const check = await withTimeout(checkCapture(entry.captureId), MATCH_REQUEST_TIMEOUT_MS);
      const verdict = verdictFromBottleCheck(check, { afterNoneOfThese: false, evidence: bottleEvidence(check, entry.gtin) });
      const plan = planInventoryMode(verdict, { dupesChecked: true, brandConflict: Boolean(check.brandConflict) });
      const found = runEntry(verdict, {
        captureId: entry.captureId,
        run: entry.run,
        now: entry.lastScannedAt,
        reason: plan.action === "add" ? "confirm" : plan.reason,
        readSoFar: check.readSoFar,
        brandConflict: check.brandConflict,
      });
      if (plan.action === "add") {
        const hints = await withTimeout(getPolishDupeHints([plan.shadeId]), QUICK_REQUEST_TIMEOUT_MS).catch(() => null);
        const dupe = shelfDupeFromHint(hints?.results[plan.shadeId]);
        if (dupe) Object.assign(found, { dupe, verdict: "near_dupe", hold: { reason: "near_dupe", state: "waiting" } });
      }
      dispatchShelf({ type: "replaced", key: entry.key, entry: found });
      return false;
    }, "Couldn't look it up");

  return {
    step,
    current,
    busy,
    error: shelfError,
    start,
    open,
    close,
    next,
    skip,
    decline,
    save,
    pick,
    noneOfThese,
    backToList,
    create,
    lookUpAgain,
    /** The summary is read: this run is over. */
    done: () => {
      setStep({ at: "closed" });
      inventory.finishRun();
    },
  };
}

export type ShelfReview = ReturnType<typeof useShelfReview>;
