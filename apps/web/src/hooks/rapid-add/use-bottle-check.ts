"use client";

import { useCallback, useRef } from "react";
import {
  onlyOptionalBoxLeft,
  serverWantsNoMoreFrames,
  shouldAutoCheck,
  type BottleSurface,
  type CaptureCheckResponse,
} from "swatchwatch-shared";
import { answerCaptureQuestion, checkCapture, getPolishDupes } from "@/lib/api";
import { trackEvent } from "@/lib/telemetry";
import {
  NEAR_DUPE_CARD_MAX,
  resolveNearDupeVerdict,
  verdictFromBottleCheck,
  verdictFromCheck,
  type CaptureVerdict,
  type NearDupeVerdict,
} from "@/lib/capture-verdict";
import { bottleEvidence } from "@/lib/bottle-rapid-add";
import {
  ADD_GUARD_EVENTS,
  addGuardTelemetry,
  readSuppressedGuardKeys,
  safeSessionStorage,
  shadeGuardKey,
} from "@/lib/add-guard";
import { trackDupeWarningShown } from "@/lib/metrics-events";
import {
  withTimeout,
  dispatchWhileCurrent,
  failureReason,
  MATCH_REQUEST_TIMEOUT_MS,
  runCheckOnce,
  type SessionAction,
} from "@/lib/rapid-add-flow";
import type { ScannedBarcode } from "@/lib/barcode-scan";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";

/** The near-dupe lookup's limit in a run, where no card waits for it and an unanswered one holds the bottle. */
const RUN_DUPE_TIMEOUT_MS = 8_000;

/** Funnel extras for a near-dupe verdict (no PII: the catalog shade id only). */
export function nearDupeDetails(verdict: NearDupeVerdict) {
  return addGuardTelemetry({
    surface: "rapid-add",
    intent: "own",
    guardKey: shadeGuardKey(verdict.shadeId),
    response: verdict.dupes,
  });
}

/** Asks the server what the bottle is (read-only) and shows the answer. */
export function useBottleCheck(scan: BottleScan) {
  const {
    session,
    dispatch,
    sessionRef,
    scanRef,
    ensureSession,
    framesRef,
    uploadChainRef,
    bottleRef,
    applyBottle,
    setManualSurface,
    queuedSkipsRef,
    changeQueuedSkips,
    setReadSoFar,
    stickyRef,
    failAction,
    dupeCheckedRef,
    verdictFunnel,
    runRef,
  } = scan;

  /** The scan whose bottle check is running (`runCheckOnce`). */
  const bottleCheckRef = useRef<number | null>(null);

  /**
   * Show a verdict from a read-only check (nothing is added yet). A shade the user doesn't own
   * first gets its near-dupe lookup (one call, 2 s cap, never blocking), and the answer is
   * remembered so the shelf doesn't ask again.
   *
   * `check`: the verdict answers this check of the scan's photos, so inventory mode may take it
   * (#533). A shade the user picked on a card is shown on a card.
   */
  const presentVerdict = useCallback(async (
    base: CaptureVerdict | null,
    barcode: ScannedBarcode | null,
    check?: CaptureCheckResponse,
  ) => {
    const scan = scanRef.current;
    const inRun = () => (check ? runRef.current : null);
    let verdict = base;
    if (base) {
      const result = await resolveNearDupeVerdict(base, {
        // Nobody sees a warning in a run, so one silenced on a card still counts, and nobody waits for it.
        suppressed: inRun() ? new Set() : readSuppressedGuardKeys(safeSessionStorage()),
        timeoutMs: inRun() ? RUN_DUPE_TIMEOUT_MS : undefined,
        loadDupes: (shadeId) => getPolishDupes(shadeId, { limit: NEAR_DUPE_CARD_MAX }),
      });
      if (scanRef.current !== scan) return;
      const run = inRun();
      if (run && check) {
        run.result(result.verdict, check, { dupesChecked: result.answered });
        return;
      }
      verdict = result.verdict;
      if (result.answered && base.kind === "checked" && base.shadeId) dupeCheckedRef.current.add(base.shadeId);
      if (result.failure) {
        trackEvent(ADD_GUARD_EVENTS.checkFailed, {
          page: "rapid-add",
          intent: "own",
          shade: base.kind === "checked" ? (base.shadeId ?? "new") : "new",
          reason: result.failure.reason,
        });
      }
      if (verdict?.kind === "near_dupe") {
        trackDupeWarningShown({
          surface: "rapid_add",
          response: verdict.dupes,
          details: nearDupeDetails(verdict),
        });
      }
    }
    dispatch({ type: "verdict_resolved", verdict });
    // Before the render: a photo or skip answered right now must not start another check.
    sessionRef.current = { ...sessionRef.current, verdict };
    if (verdict) {
      verdictFunnel.shown(verdict, { barcodeEngine: barcode?.engine ?? null, frames: framesRef.current.length });
    }
  }, [dispatch, dupeCheckedRef, framesRef, runRef, scanRef, sessionRef, verdictFunnel]);

  /** Check the bottle sequence's photos (read-only) and show the verdict: match, pick, create card or not found. */
  const runBottleCheck = useCallback(
    () =>
      runCheckOnce({
        running: bottleCheckRef,
        currentScan: () => scanRef.current,
        hasVerdict: () => sessionRef.current.verdict !== null,
        dispatch,
        check: async (isCurrent, apply) => {
          const captureId = await ensureSession(sessionRef.current.barcode);
          if (!isCurrent()) return;
          apply({ type: "busy", busy: "checking" });
          const check = await withTimeout(checkCapture(captureId), MATCH_REQUEST_TIMEOUT_MS).catch((error: unknown) => {
            // In a run the bottle waits with its photos read, and can be looked up again (#533).
            if (!isCurrent() || !runRef.current) throw error;
            runRef.current.checkFailed();
            return null;
          });
          if (!check || !isCurrent()) return;
          applyBottle({ type: "check_received", nextFrame: check.nextFrame, brandConflict: check.brandConflict });
          if (check.readSoFar) setReadSoFar(check.readSoFar);
          const barcode = sessionRef.current.barcode;
          await presentVerdict(
            verdictFromBottleCheck(check, { afterNoneOfThese: false, evidence: bottleEvidence(check, barcode?.gtin) }),
            barcode,
            check,
          );
        },
        failure: (error) => `Couldn't check that bottle: ${failureReason(error)}. Tap Find match.`,
      }),
    [dispatch, runRef, scanRef, sessionRef, ensureSession, applyBottle, setReadSoFar, presentVerdict],
  );

  const checkBarcode = useCallback(
    async (captureId: string, barcode: ScannedBarcode, check?: CaptureCheckResponse) => {
      // A slow check (or its timeout) of a scan the user left must not land on the next one.
      const scan = scanRef.current;
      const apply = dispatchWhileCurrent<SessionAction>(() => scanRef.current === scan, dispatch);
      try {
        apply({ type: "busy", busy: "checking" });
        const answer = check ?? (await withTimeout(checkCapture(captureId), MATCH_REQUEST_TIMEOUT_MS));
        if (scanRef.current !== scan) return;
        await presentVerdict(verdictFromCheck(answer, barcode), barcode);
      } catch (error) {
        apply({
          type: "failed",
          error: `Couldn't check that barcode: ${failureReason(error)}. Tap Find match.`,
        });
      }
    },
    [dispatch, presentVerdict, scanRef],
  );

  /**
   * "Can't see it". The next side is asked for at once; the skip waits its turn behind the photos
   * still being read, because the server plans each ask from what came before.
   */
  function handleSkipSurface(surface: BottleSurface) {
    if (queuedSkipsRef.current.includes(surface)) return;
    const scan = scanRef.current;
    const ahead = framesRef.current.filter((f) => f.status === "uploading").map((f) => f.localId);
    setManualSurface(null);
    changeQueuedSkips([...queuedSkipsRef.current, surface]);
    uploadChainRef.current = uploadChainRef.current.then(async () => {
      // Another bottle, or the side was picked again meanwhile.
      if (scanRef.current !== scan || !queuedSkipsRef.current.includes(surface)) return;
      // A photo before it that ended the scan needs no skip. One that did not send keeps its message
      // and "Try again" up, and this side is asked for again.
      const ended = ahead.length > 0 && serverWantsNoMoreFrames(bottleRef.current);
      const failed = framesRef.current.some((f) => f.status === "failed" && ahead.includes(f.localId));
      if (!ended && !failed && !sessionRef.current.verdict) await skipSurface(surface);
      if (scanRef.current === scan) changeQueuedSkips(queuedSkipsRef.current.filter((s) => s !== surface));
    });
  }

  async function skipSurface(surface: BottleSurface) {
    const scan = scanRef.current;
    dispatch({ type: "busy", busy: "skipping" });
    try {
      const captureId = await ensureSession(session.barcode);
      if (scanRef.current !== scan) return;
      dispatch({ type: "busy", busy: "skipping" });
      const res = await withTimeout(
        answerCaptureQuestion(captureId, { skipSurface: surface }),
        MATCH_REQUEST_TIMEOUT_MS,
      );
      if (scanRef.current !== scan) return;
      trackEvent("rapid_add.bottle_skip", { surface });
      const next = applyBottle({ type: "surface_skipped", surface, nextFrame: res.nextFrame });
      if (res.readSoFar) setReadSoFar(res.readSoFar);
      dispatch({ type: "status_received", status: res.status, question: res.question });
      const uploaded = framesRef.current.filter((f) => f.status === "uploaded").length;
      const waiting = framesRef.current.some((f) => f.status === "uploading");
      const done =
        shouldAutoCheck(next, uploaded) ||
        (uploaded > 0 && !waiting && onlyOptionalBoxLeft(next, { brandKnown: Boolean(stickyRef.current.brandId) }));
      if (done) await runBottleCheck();
    } catch (error) {
      if (scanRef.current !== scan) return;
      failAction("skip", error, () => handleSkipSurface(surface));
    }
  }

  return {
    presentVerdict,
    runBottleCheck,
    checkBarcode,
    handleSkipSurface,
  };
}

export type BottleCheck = ReturnType<typeof useBottleCheck>;
