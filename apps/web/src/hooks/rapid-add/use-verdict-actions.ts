"use client";

import { useEffect, useRef } from "react";
import {
  createPolishRequestFromCard,
  type CaptureCheckCandidate,
  type CreateCardEdits,
  type Polish,
  resolveDisplayHex,
} from "swatchwatch-shared";
import {
  answerCaptureQuestion,
  createPolish,
  finalizeCapture,
  getCaptureStatus,
  getPolish,
  updatePolish,
} from "@/lib/api";
import { runPlace } from "@/lib/run-place";
import { isSavingVerdict } from "@/lib/rapid-add-verdict-events";
import {
  NEAR_DUPE_OUTCOMES,
  checkedFromNearDupe,
  ownedEntryAfterVerdict,
  resolveCaptureVerdict,
  verdictFromBottleCheck,
  withOwnedEntry,
  type CaptureVerdict,
  type CheckedVerdict,
  type CreateCardVerdict,
  type NearDupeChoice,
  type NearDupeVerdict,
  type PickVerdict,
} from "@/lib/capture-verdict";
import {
  type SavedNotice,
  addedText,
  savedNotice,
  undoneNotice,
  bottleEvidence,
  verdictAfterBottleAdd,
  verdictAfterCreate,
  verdictForPolish,
  verdictFromPickedCandidate,
} from "@/lib/bottle-rapid-add";
import { undoCaptureSave } from "@/lib/rapid-add-api";
import { trackDupeWarningOutcome } from "@/lib/metrics-events";
import { notifyPolishChanged, onPolishChanged } from "@/lib/polish-changes";
import {
  withTimeout,
  failureReason,
  lateFailureMessage,
  MATCH_REQUEST_TIMEOUT_MS,
  QUICK_REQUEST_TIMEOUT_MS,
  requestFailureMessage,
  RequestTimeoutError,
  type QuestionAction,
} from "@/lib/rapid-add-flow";
import type { ShelfActed } from "@/lib/rapid-add-shelf";
import type { ScannedBarcode } from "@/lib/barcode-scan";
import { nearDupeDetails, type BottleCheck } from "@/hooks/rapid-add/use-bottle-check";
import type { BottleScan } from "@/hooks/rapid-add/use-bottle-scan";
import type { ScanShelf } from "@/hooks/rapid-add/use-scan-shelf";

/** The match is saved, but its result did not load. */
const RESULT_FAILURE = {
  what: "Couldn't load the result",
  next: "Try again.",
  fallback: "Couldn't load the result. Try again.",
};

/**
 * What the user does with a result: add, wishlist, create, pick, undo, or move on. A request that
 * answers after the user moved on never touches the next bottle.
 *
 * Call it after `useScanShelf`: the shelf records a saved result before the next bottle starts.
 */
export function useVerdictActions(scan: BottleScan, check: BottleCheck, scanShelf: ScanShelf) {
  const {
    bottleSequence,
    session,
    dispatch,
    sessionRef,
    scanRef,
    scanDispatch,
    ensureSession,
    clearHints,
    resetScan,
    dismissSession,
    framesRef,
    setFrameType,
    setBottleKey,
    doneBarcodeRef,
    notice,
    setNotice,
    setLateFailure,
    failAction,
    snapshotRef,
    loadSnapshot,
    shelfSavedRef,
    verdictFunnel,
    scanNextRef,
    cameraSectionRef,
  } = scan;
  const { presentVerdict } = check;
  const { shelfRef, shelfKey, dispatchShelf } = scanShelf;

  const nearDupeReportedRef = useRef<NearDupeVerdict | null>(null);
  /** The result of a save after which the next bottle starts by itself. */
  const advanceRef = useRef<CaptureVerdict | null>(null);
  /** The save of the card that has no answer yet (`nameSave`). */
  const cardSaveRef = useRef<{ scan: number; shadeId: string; status: "owned" | "wishlist"; id: string } | null>(null);
  /** Marks the changes the card made itself (`notifyPolishChanged`). */
  const sourceRef = useRef({});
  /** The card whose save the saved line can undo. */
  const undoableRef = useRef<CaptureVerdict | null>(null);
  const undoingRef = useRef<string | null>(null);
  /** The pick list the user has already answered (a candidate, or "None of these"). */
  const answeredPickRef = useRef<PickVerdict | null>(null);

  /**
   * Leave a scan that has no result: a wrong photo, or one that is stuck. The server counts the
   * session as abandoned, so nothing is sent. Hints stay: it is still the same bottle.
   */
  function handleStartOver() {
    dispatchShelf({ type: "scan_ended" });
    setBottleKey((key) => key + 1);
    resetScan();
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /**
   * `scan`: the scan the request belongs to; a result that comes back after the user left it
   * changes nothing on screen. `acted`: the verdict card whose Add ran finalize, when there is
   * one (its outcome is reported).
   */
  async function resolveVerdict(
    captureId: string,
    scan: number,
    displayHint?: string,
    acted?: CaptureVerdict | null,
  ) {
    const apply = scanDispatch(scan);
    const status = await withTimeout(getCaptureStatus(captureId), QUICK_REQUEST_TIMEOUT_MS);
    apply({
      type: "outcome_received",
      outcome: {
        status: status.status,
        acceptedEntityType: status.acceptedEntityType,
        acceptedEntityId: status.acceptedEntityId,
        metadata: status.metadata,
      },
    });
    if (status.status === "needs_question") {
      apply({ type: "status_received", status: status.status, question: status.question });
      return;
    }
    const snapshot = await (snapshotRef.current ?? loadSnapshot());
    const verdict = await resolveCaptureVerdict(status, snapshot, { displayHint });
    apply({ type: "verdict_resolved", verdict });
    if (verdict) {
      // A result of a scan the user left is not shown, so it is no verdict of its own (the add of
      // the card that ran finalize was reported when finalize answered).
      if (scanRef.current === scan) {
        verdictFunnel.finalized(
          verdict,
          { barcodeEngine: sessionRef.current.barcode?.engine ?? null, frames: framesRef.current.length },
          acted,
        );
      }
      // The collection changed either way.
      const entry = ownedEntryAfterVerdict(verdict);
      if (entry && snapshot) {
        snapshotRef.current = Promise.resolve(withOwnedEntry(snapshot, entry));
      }
    }
  }

  /** The match is saved but loading its verdict failed: fetch the result again. */
  async function handleRetryResolve() {
    const captureId = session.captureId;
    if (!captureId) return;
    const scan = scanRef.current;
    dispatch({ type: "busy", busy: "resolving" });
    try {
      await resolveVerdict(captureId, scan, undefined, session.verdict);
    } catch (error) {
      scanDispatch(scan)({ type: "failed", error: requestFailureMessage(error, RESULT_FAILURE) });
    }
  }

  async function handleFinalize() {
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    // "Scan next" while this is on its way: the add is still saved and reported, but its result
    // (or its error) belongs to a bottle the user left and must not land on the next one.
    const apply = scanDispatch(scan);
    const verdict = session.verdict;
    let answered = false;
    dispatch({ type: "busy", busy: "finalizing" });
    try {
      const captureId = await ensureSession(session.barcode);
      apply({ type: "busy", busy: "finalizing" });
      const res = await withTimeout(runPlace.save((place) => finalizeCapture(captureId, place)), MATCH_REQUEST_TIMEOUT_MS);
      answered = true;
      // A match is saved by finalize itself: the card's add counts even if loading its result fails.
      if (res.status === "matched") {
        verdictFunnel.outcome(verdict, "added");
        if (verdict && scanRef.current !== scan) markLateSave(shelfEntry, "added");
      }
      apply({ type: "status_received", status: res.status, question: res.question });
      if (res.status === "matched" || res.status === "unmatched") {
        await resolveVerdict(captureId, scan, undefined, verdict);
      }
    } catch (error) {
      // Add on a card, the user moved on or left by a link meanwhile, and it failed before
      // anything was saved (a verdict already counted as added keeps that outcome).
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan && verdict?.display && !answered) {
        setLateFailure(lateFailureMessage("add", verdict.display, error));
      }
      if (error instanceof RequestTimeoutError && verdict && !answered) {
        // Add on a verdict card: say so under the card, with its own Try again.
        if (scanRef.current === scan) failAction("add", error, () => void handleFinalize());
        return;
      }
      apply({
        type: "failed",
        error: requestFailureMessage(
          error,
          answered
            ? RESULT_FAILURE
            : { what: "Couldn't find a match", next: "Tap Find match.", fallback: "Matching failed. Try again." },
        ),
      });
    }
  }

  async function handleAnswer(answer: string, displayHint?: string) {
    const captureId = session.captureId;
    if (!captureId || !session.question) return;
    const questionId = session.question.id;
    let answered = false;
    const scan = scanRef.current;
    const apply = scanDispatch(scan);
    dispatch({ type: "busy", busy: "answering" });
    try {
      const res = await withTimeout(
        runPlace.save((place) => answerCaptureQuestion(captureId, { questionId, answer, ...place })),
        MATCH_REQUEST_TIMEOUT_MS,
      );
      answered = true;
      apply({ type: "status_received", status: res.status, question: res.question });
      if (res.status === "matched" || res.status === "unmatched") {
        await resolveVerdict(captureId, scan, displayHint);
      }
    } catch (error) {
      apply({
        type: "failed",
        error: requestFailureMessage(
          error,
          answered
            ? RESULT_FAILURE
            : { what: "Couldn't send that answer", next: "Try again.", fallback: "Couldn't send that answer. Try again." },
        ),
      });
    }
  }

  /** Unknown barcode → label photo, in the same session so the barcode is learned on the match. */
  function handlePhotographLabel() {
    verdictFunnel.outcome(session.verdict, "label_photo");
    dispatch({ type: "label_requested" });
    setFrameType("label");
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** The funnel outcome of a near-dupe verdict (`dupe.warning_outcome`, once per verdict). */
  function reportNearDupeOutcome(verdict: NearDupeVerdict, choice: NearDupeChoice, via: string) {
    if (nearDupeReportedRef.current === verdict) return;
    nearDupeReportedRef.current = verdict;
    trackDupeWarningOutcome({
      surface: "rapid_add",
      response: verdict.dupes,
      outcome: NEAR_DUPE_OUTCOMES[choice],
      details: { ...nearDupeDetails(verdict), via },
    });
  }

  function handleNearDupeLink(verdict: NearDupeVerdict) {
    reportNearDupeOutcome(verdict, "cancel", "dupe_link");
    // Followed while Add anyway / Wishlist is still on its way: that save reports its own
    // outcome, and a save that fails is then the skip.
    verdictFunnel.left(verdict, isSavingVerdict(session.busy));
  }

  function handleAddToCollection() {
    const verdict = session.verdict;
    if (verdict?.kind === "near_dupe") reportNearDupeOutcome(verdict, "add_anyway", "button");
    // The guided sequence adds a catalog shade straight to the inventory; a SKU without a shade
    // (and the legacy path) still goes through finalize.
    if (bottleSequence && (verdict?.kind === "checked" || verdict?.kind === "near_dupe") && verdict.shadeId) {
      void handleBottleAdd(verdict);
    } else {
      void handleFinalize();
    }
  }

  /**
   * The name of the card's save (`saveId`). The server counts a named save once, from the polish as it is
   * then, so a retry is the same save and never one bottle more (#1039). It is on the scan's shelf entry
   * before the save is sent: a repeat from the shelf, or after a reload, is the same save too. The answer
   * clears it.
   */
  function nameSave(shadeId: string, status: "owned" | "wishlist"): { saveId: string; retry: boolean; answered: () => void } {
    const key = shelfRef.current.currentKey;
    const entry = shelfRef.current.entries.find((e) => e.key === key);
    // Without a known user there is no shelf to keep it on.
    const mine = cardSaveRef.current?.scan === scanRef.current ? cardSaveRef.current : null;
    const last = [mine, entry && { shadeId: entry.shadeId, ...entry.attempt }].find(
      (save) => save?.id && save.shadeId === shadeId && save.status === status,
    );
    const saveId = last?.id ?? crypto.randomUUID();
    cardSaveRef.current = { scan: scanRef.current, shadeId, status, id: saveId };
    if (key) dispatchShelf({ type: "attempt", key, attempt: { id: saveId, status } });
    const answered = () => {
      if (cardSaveRef.current?.id === saveId) cardSaveRef.current = null;
      if (key) dispatchShelf({ type: "attempt", key });
    };
    return { saveId, retry: last !== undefined, answered };
  }

  /** The save of a bottle the user has left landed: its shelf entry shows it, its card is gone. */
  function markLateSave(key: string | null, acted: ShelfActed | undefined, quantity?: number) {
    if (key) dispatchShelf({ type: "acted", key, acted, quantity });
  }

  /** The card's polish as it is now, when the shelf changed it; else null. */
  async function readIfStale({ shadeId }: CheckedVerdict | NearDupeVerdict): Promise<Polish | null> {
    if (!shadeId || !shelfSavedRef.current.has(shadeId)) return null;
    return withTimeout(getPolish(shadeId), QUICK_REQUEST_TIMEOUT_MS);
  }

  async function handleBottleAdd(verdict: CheckedVerdict | NearDupeVerdict) {
    const { shadeId } = verdict;
    if (!shadeId) return;
    const another = verdict.kind === "checked" && verdict.relationship === "owned";
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "finalizing" });
    try {
      const captureId = await ensureSession(session.barcode);
      dispatch({ type: "busy", busy: "finalizing" });
      // Only to say what the save did: a polish that was added elsewhere since the check keeps its count.
      const before = another ? null : await withTimeout(getPolish(shadeId), QUICK_REQUEST_TIMEOUT_MS);
      const { saveId, retry, answered } = nameSave(shadeId, "owned");
      const updated = await withTimeout(
        // Another bottle of a polish the user has stays with the first: the server moves nothing for a scan.
        runPlace.save((place) => updatePolish(shadeId, { status: "owned", captureId, saveId, ...(another ? { addBottle: true } : place) })),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      answered();
      notifyPolishChanged(updated, sourceRef.current);
      void loadSnapshot();
      verdictFunnel.outcome(verdict, "added");
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, another ? "bought_another" : "added", updated.quantity);
        return;
      }
      const result = verdictAfterBottleAdd(verdict, updated);
      // "I didn't buy another" on the result card takes back this verdict's add.
      verdictFunnel.follows(result, verdict);
      // A retry finds the polish its first try added.
      showSaved(result, addedText(retry ? null : before, updated));
    } catch (error) {
      // The user had moved on, or left by a link, while the add was on its way, and it failed:
      // nothing was saved.
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("add", verdict.display, error));
        return;
      }
      failAction("add", error, () => void handleBottleAdd(verdict));
    }
  }

  async function handleCreate(verdict: CreateCardVerdict, edits: CreateCardEdits, status: "owned" | "wishlist") {
    const scan = scanRef.current;
    const asked = status;
    dispatch({ type: "busy", busy: "creating" });
    try {
      const created = await withTimeout(
        runPlace.save((place) => createPolish({ ...createPolishRequestFromCard(verdict.card, edits, status), ...(status === "owned" ? place : {}) })),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      // Show what was saved: after a timeout this can be the first try's polish, from before the
      // card was edited.
      edits = {
        ...edits,
        brand: created.brand,
        shadeName: created.name,
        hex: resolveDisplayHex(created) ?? edits.hex,
      };
      status = created.status === "wishlist" ? "wishlist" : "owned";
      void loadSnapshot();
      verdictFunnel.outcome(verdict, status === "owned" ? "added" : "wishlisted");
      if (scanRef.current !== scan) return;
      const result = verdictAfterCreate(created, verdict.card, edits, status, asked);
      // Wishlist leaves an owned polish owned. With Undo all the same: an Add of this scan whose answer
      // was lost may have made it so, and undoing a save that changed nothing changes nothing.
      showSaved(result, status === "owned" && asked === "wishlist" ? "Already in your collection" : undefined);
    } catch (error) {
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) return;
      failAction(status === "owned" ? "create_owned" : "create_wishlist", error, () =>
        void handleCreate(verdict, edits, status),
      );
    }
  }

  /**
   * A pick list is answered once. The verdict that follows waits on the near-dupe lookup (up to
   * 2 s), and a second tap meanwhile must not show a second verdict.
   */
  function answerPick(verdict: PickVerdict): boolean {
    if (answeredPickRef.current === verdict) return false;
    answeredPickRef.current = verdict;
    // The card disables its rows while this is on.
    dispatch({ type: "busy", busy: "checking" });
    return true;
  }

  function handlePick(verdict: PickVerdict, candidate: CaptureCheckCandidate) {
    if (!answerPick(verdict)) return;
    verdictFunnel.outcome(verdict, "picked");
    void presentVerdict(verdictFromPickedCandidate(verdict.check, candidate), session.barcode);
  }

  function handleNoneOfThese(verdict: PickVerdict) {
    if (!answerPick(verdict)) return;
    verdictFunnel.outcome(verdict, "none_of_these");
    const evidence = bottleEvidence(verdict.check, session.barcode?.gtin);
    void presentVerdict(
      verdictFromBottleCheck(verdict.check, { afterNoneOfThese: true, evidence }),
      session.barcode,
    );
  }

  async function handleAddToWishlist(verdict: CaptureVerdict) {
    if ((verdict.kind !== "checked" && verdict.kind !== "near_dupe") || !verdict.shadeId) return;
    if (verdict.kind === "near_dupe") reportNearDupeOutcome(verdict, "wishlist", "button");
    const checked: CheckedVerdict = verdict.kind === "near_dupe" ? checkedFromNearDupe(verdict) : verdict;
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "wishlisting" });
    try {
      const current = await readIfStale(verdict);
      if (current?.status === "owned") {
        scanDispatch(scan)({ type: "failed", error: "You own this one now, so it stays in your collection." });
        return;
      }
      const captureId = await ensureSession(session.barcode);
      dispatch({ type: "busy", busy: "wishlisting" });
      const { saveId, answered } = nameSave(verdict.shadeId, "wishlist");
      const updated = await withTimeout(
        updatePolish(verdict.shadeId, { status: "wishlist", captureId, saveId }),
        QUICK_REQUEST_TIMEOUT_MS,
      );
      answered();
      // The API keeps an owned polish owned (#851): an Add whose answer was lost got there first (#916).
      if (updated.status === "owned") {
        void loadSnapshot();
        verdictFunnel.outcome(verdict, "added");
        if (scanRef.current !== scan) {
          markLateSave(shelfEntry, "added", updated.quantity);
          return;
        }
        showSaved(verdictAfterBottleAdd(verdict, updated), addedText(updated, updated));
        return;
      }
      verdictFunnel.outcome(verdict, "wishlisted");
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, "wishlisted");
        return;
      }
      const result: CheckedVerdict = { ...checked, relationship: "wishlisted", wishlistedNow: true };
      showSaved(result);
    } catch (error) {
      verdictFunnel.saveFailed(verdict, scanRef.current !== scan);
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("wishlist", verdict.display, error));
        return;
      }
      failAction("wishlist", error, () => void handleAddToWishlist(verdict));
    }
  }

  function handleQuestionAction(action: QuestionAction) {
    setFrameType(action === "scan_barcode" ? "barcode" : "label");
    cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /**
   * "I didn't buy another": the server takes back the bottle this scan counted, by the scan's name. One goes
   * whatever the shelf or another tab counted since (#917), and only once: after a lost answer the repeat
   * gets the first one's (#1039).
   */
  async function handleUndoQuantity() {
    const verdict = session.verdict;
    const { captureId } = session;
    if (verdict?.kind !== "owned" || !verdict.shadeId || !captureId) return;
    const scan = scanRef.current;
    const shelfEntry = shelfRef.current.currentKey;
    dispatch({ type: "busy", busy: "undoing" });
    try {
      const { restored } = await withTimeout(undoCaptureSave(captureId, { takeOneBottle: true }), QUICK_REQUEST_TIMEOUT_MS);
      const quantity = restored?.quantity ?? verdict.previousQuantity;
      // For whatever page is open by then.
      void getPolish(verdict.shadeId).then((polish) => notifyPolishChanged(polish, sourceRef.current), () => undefined);
      verdictFunnel.undone(verdict);
      if (scanRef.current !== scan) {
        markLateSave(shelfEntry, undefined, quantity);
        return;
      }
      if (quantity !== verdict.previousQuantity) {
        dispatch({ type: "verdict_resolved", verdict: { ...verdict, previousQuantity: quantity } });
      }
      dispatch({ type: "quantity_restored" });
      const snapshot = await snapshotRef.current;
      if (snapshot) {
        snapshotRef.current = Promise.resolve(
          withOwnedEntry(snapshot, {
            inventoryItemId: verdict.inventoryItemId,
            shadeId: verdict.shadeId,
            brand: "",
            name: verdict.display,
            quantity,
            hex: verdict.hex,
          }),
        );
      }
    } catch (error) {
      if (scanRef.current !== scan) {
        setLateFailure(lateFailureMessage("undo", verdict.display, error));
        return;
      }
      if ((error as { status?: unknown }).status === 409 && error instanceof Error) {
        // Not in the collection any more, say: trying again cannot work.
        dispatch({ type: "failed", error: error.message });
        return;
      }
      failAction("undo", error, () => void handleUndoQuantity());
    }
  }

  /** On to the next bottle. `barcode`: the one read off the bottle the user is done with. */
  function leaveBottle(barcode: ScannedBarcode | null) {
    doneBarcodeRef.current = barcode ? { gtin: barcode.gtin, at: Date.now() } : null;
    dispatchShelf({ type: "scan_ended" });
    setBottleKey((key) => key + 1);
    clearHints();
    resetScan();
  }

  /**
   * The result of a save. When it leaves nothing to do on its card, the line above the camera says
   * what was saved and the next bottle starts by itself (the effect below), one tap less.
   * `text` replaces the line's own words. `undo`: the save changed something the line can take back.
   */
  function showSaved(result: CaptureVerdict, text?: string) {
    const saved = savedNotice(result);
    if (saved) {
      undoableRef.current = session.verdict;
      setNotice({ ...saved, ...(text ? { text } : {}), captureId: session.captureId || undefined });
      advanceRef.current = result;
    }
    dispatch({ type: "verdict_resolved", verdict: result });
  }

  /**
   * Take back the save the saved line tells of. Safe to repeat: the server undoes it once and gives
   * a repeat the same answer, so a lost answer is just "Try again".
   */
  async function handleUndoSave() {
    const saved = notice;
    const captureId = saved?.captureId;
    if (!saved || !captureId || undoingRef.current === captureId) return;
    undoingRef.current = captureId;
    const acted = undoableRef.current;
    const update = (next: SavedNotice) => setNotice((current) => (current?.captureId === captureId ? next : current));
    update({ ...saved, undoing: true, failure: undefined });
    try {
      const undone = await withTimeout(undoCaptureSave(captureId), QUICK_REQUEST_TIMEOUT_MS);
      verdictFunnel.undone(acted);
      const { restored } = undone;
      dispatchShelf({ type: "undone", captureId, restored, shadeDeleted: undone.shadeDeleted });
      void loadSnapshot();
      update(undoneNotice(saved, restored));
    } catch (error) {
      const refused = (error as { status?: unknown }).status === 409 && error instanceof Error;
      update({
        ...saved,
        undoing: false,
        // Changed since: trying again cannot work, so its button goes.
        ...(refused ? { captureId: undefined } : {}),
        failure: refused ? error.message : `Couldn't undo that: ${failureReason(error)}.`,
      });
    } finally {
      undoingRef.current = null;
    }
  }

  // The shelf below the card can change its polish: the card then says what there is now.
  useEffect(
    () =>
      onPolishChanged((polish) => {
        const { verdict, quantityRestored } = sessionRef.current;
        const next = verdict && verdictForPolish(verdict, polish, { restored: quantityRestored });
        if (!verdict || !next) return;
        verdictFunnel.follows(next, verdict);
        dispatch({ type: "verdict_refreshed", from: verdict, verdict: next });
      }, sourceRef.current),
    [dispatch, sessionRef, verdictFunnel],
  );

  // Declared after the shelf effect, which records the result first (and needs `shelfKey`).
  useEffect(() => {
    const saved = session.verdict;
    if (!saved || !shelfKey || advanceRef.current !== saved) return;
    advanceRef.current = null;
    leaveBottle(session.barcode);
  });
  // Once the result is off the page: scrolling while it still sits above the camera goes past it.
  const readyForNext = notice !== null && session.verdict === null;
  useEffect(() => {
    if (readyForNext) cameraSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [cameraSectionRef, readyForNext]);

  function handleScanNext() {
    // Cancel on a near-dupe verdict: nothing is added.
    const verdict = sessionRef.current.verdict;
    if (verdict?.kind === "near_dupe") reportNearDupeOutcome(verdict, "cancel", "scan_next");
    // Moving on from a verdict with nothing saved. A save still on its way reports its own outcome.
    if (!isSavingVerdict(sessionRef.current.busy)) verdictFunnel.outcome(verdict, "skipped");
    dismissSession();
    setNotice(null);
    setLateFailure(null);
    leaveBottle(sessionRef.current.barcode);
  }
  useEffect(() => {
    scanNextRef.current = handleScanNext;
  });

  return {
    handleFinalize,
    handleRetryResolve,
    handleAnswer,
    handleQuestionAction,
    handlePhotographLabel,
    handleAddToCollection,
    handleAddToWishlist,
    handleCreate,
    handlePick,
    handleNoneOfThese,
    handleUndoQuantity,
    handleUndoSave,
    handleNearDupeLink,
    handleScanNext,
    handleStartOver,
    leaveBottle,
  };
}

export type VerdictActions = ReturnType<typeof useVerdictActions>;
