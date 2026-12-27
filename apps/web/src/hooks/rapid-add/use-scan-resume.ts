"use client";

import { useEffect, useRef, useState } from "react";
import { onlyOptionalBoxLeft, shouldAutoCheck } from "swatchwatch-shared";
import { getCaptureStatus, getCurrentUserId } from "@/lib/api";
import { failureReason, QUICK_REQUEST_TIMEOUT_MS, withTimeout } from "@/lib/rapid-add-flow";
import {
  clearStoredScans,
  mayResumeScan,
  planResume,
  planStoredScan,
  readStoredScan,
  RESUME_COPY,
  scanStorageKey,
  writeStoredScan,
  type StoredScan,
} from "@/lib/rapid-add-resume";
import { safeShelfStorage } from "@/lib/rapid-add-shelf";
import { trackEvent } from "@/lib/telemetry";
import type { BottleCheck } from "@/hooks/rapid-add/use-bottle-check";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";

/** One look at the scan; past it the page offers "Try again" instead of holding the camera back. */
const STATUS_TIMEOUT_MS = 12_000;
/** A photo that was on its way when the page went can take the server a few seconds more. */
const PHOTO_WAIT_MS = 1_500;
const PHOTO_WAIT_TRIES = 4;

/**
 * Brings back the scan that was open when the page went away, and remembers the one that is open.
 * `userKey`: the shelf's, null until the user is known.
 */
export function useScanResume(scan: BottleScan, check: BottleCheck, userKey: string | null) {
  const {
    captureMode,
    bottleSequence,
    session,
    frames,
    bottle,
    queuedSkips,
    readSoFar,
    stickyRef,
    stickyUserRef,
    bottleKey,
    resuming,
    setResuming,
    restoreScan,
  } = scan;
  const { runBottleCheck } = check;
  /** `bottleKey`: the bottle it is about. A scan that is not back is told of until the first photo. */
  const [note, setNote] = useState<{ text: string; bottleKey: number; restored: boolean } | null>(null);
  const bottleKeyRef = useRef(bottleKey);
  useEffect(() => {
    bottleKeyRef.current = bottleKey;
  });
  /** Whose scan is stored. Null while the user is unknown: nothing is stored then. */
  const userRef = useRef<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const settledRef = useRef(false);

  useEffect(() => {
    if (settledRef.current || !userKey || !captureMode.ready) return;
    const store = safeShelfStorage();
    let key = "";
    let cancelled = false;
    const settle = (text: string | null, restored = false) => {
      settledRef.current = true;
      setNote(text === null ? null : { text, bottleKey: bottleKeyRef.current, restored });
      setFailure(null);
      setResuming(false);
    };
    async function resume(open: StoredScan, captureId: string) {
      for (let tried = 1; ; tried += 1) {
        const status = await withTimeout(getCaptureStatus(captureId), STATUS_TIMEOUT_MS);
        if (cancelled) return;
        const plan = planResume(open, status, tried >= PHOTO_WAIT_TRIES);
        if (plan.kind === "wait") {
          await new Promise((resolve) => setTimeout(resolve, PHOTO_WAIT_MS));
          if (cancelled) return;
          continue;
        }
        trackEvent("rapid_add.scan_resumed", { result: plan.kind, waited: tried - 1 });
        if (plan.kind === "drop") {
          writeStoredScan(store, key, null);
          settle(plan.text);
          return;
        }
        const next = restoreScan(plan.status, plan.photos, open);
        settle(plan.text, true);
        // A barcode is something to check, too: its photo is of no side.
        const photos = plan.photos.length + (open.barcode ? 1 : 0);
        if (
          shouldAutoCheck(next, photos) ||
          (photos > 0 && onlyOptionalBoxLeft(next, { brandKnown: Boolean(stickyRef.current.brandId) }))
        ) {
          await runBottleCheck();
        }
        return;
      }
    }
    // Off the effect's own turn: a stored scan that needs no request settles in state, too.
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      userRef.current ??= stickyUserRef.current;
      if (userRef.current === null && bottleSequence && mayResumeScan()) {
        // The first look at who this is failed. Without it a scan would be dropped without a word.
        const id = await withTimeout(getCurrentUserId(), QUICK_REQUEST_TIMEOUT_MS).catch(() => null);
        if (cancelled) return;
        if (id === null) return setFailure("Couldn't bring back your last scan: no connection.");
        userRef.current = String(id);
      }
      key = scanStorageKey(userRef.current);
      const stored = bottleSequence && userRef.current !== null ? readStoredScan(store, key) : null;
      if (!stored) return settle(null);
      const plan = planStoredScan(stored, Date.now());
      if (!plan.ask || !stored.captureId) {
        writeStoredScan(store, key, null);
        return settle(plan.ask ? RESUME_COPY.gone : plan.text);
      }
      try {
        await resume(stored, stored.captureId);
      } catch (error) {
        if (cancelled) return;
        if ((error as { status?: unknown }).status === 404) {
          writeStoredScan(store, key, null);
          return settle(RESUME_COPY.gone);
        }
        setFailure(`Couldn't bring back your last scan: ${failureReason(error)}.`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userKey, captureMode.ready, bottleSequence, attempt, stickyUserRef, stickyRef, setResuming, restoreScan, runBottleCheck]);

  // Remember the open scan, and forget it with the bottle.
  useEffect(() => {
    if (!settledRef.current || resuming || !bottleSequence || userRef.current === null) return;
    const photos = frames
      .filter((frame) => frame.status !== "failed")
      .flatMap((frame) => (typeof frame.quality.surface === "string" ? [frame.quality.surface] : []));
    const skipped = [...bottle.skipped, ...queuedSkips];
    const open = frames.length > 0 || skipped.length > 0 || (session.barcode !== null && session.captureId !== null);
    writeStoredScan(
      safeShelfStorage(),
      scanStorageKey(userRef.current),
      open
        ? {
            captureId: session.captureId,
            photos: photos as StoredScan["photos"],
            skipped,
            barcode: session.barcode,
            readSoFar,
            savedAt: Date.now(),
          }
        : null,
    );
  }, [resuming, bottleSequence, session.captureId, session.barcode, frames, bottle.skipped, queuedSkips, readSoFar]);

  return {
    /** One line about the scan that was brought back, or could not be. */
    note: note && note.bottleKey === bottleKey && (note.restored || frames.length === 0) ? note.text : null,
    failure,
    retry: () => {
      setFailure(null);
      setAttempt((n) => n + 1);
    },
    /** Give up on the stored scan and start with a new bottle. */
    startOver: () => {
      // Whoever's it was: with the user unknown its key is not known either.
      clearStoredScans(safeShelfStorage());
      settledRef.current = true;
      setFailure(null);
      setNote(null);
      setResuming(false);
    },
  };
}
