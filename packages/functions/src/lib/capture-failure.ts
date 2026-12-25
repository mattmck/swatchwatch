import type { CaptureSessionOutcome } from "swatchwatch-shared";
import { BOTTLE_RESOLVER_THRESHOLDS, BRAND_FIRST_RESOLVER_VERSIONS } from "./bottle-resolver";
import { readLastNextFrame } from "./bottle-flow";
import { toRecord } from "./capture-evidence";
import { trackEvent } from "./telemetry";

/**
 * Where a real scan stopped (#537): `capture.stage_failed`, sent when a session ends and its photos
 * did not give a clean match. Everything is read from the verdict the resolver stored with the
 * session (`metadata.resolver`); nothing is resolved again. `docs/queries/capture-failures.sql`
 * applies the same verdict rule in SQL: change both together.
 */

/**
 * What the photos came to: `ask` = a pick list; `not_in_catalog` = the create card; `unmatched` =
 * nothing to offer; `unfinished` = the user left while a photo was still asked for; `unknown` =
 * photos were sent but no verdict was stored (bottle flow off, or a session older than the audit).
 */
export type ScanVerdict = "matched" | "ask" | "not_in_catalog" | "unmatched" | "unfinished" | "unknown";

/**
 * The earliest resolver stage that stopped the scan, in pipeline order. The names are the bottle
 * eval's (`eval/bottle/scoring.ts` `FAILURE_STAGES`) where a stage can be told without a label; the
 * eval's `brand_not_in_catalog` is `brand_not_resolved` here, because the text can also be a misread.
 */
export type CaptureFailureStage =
  | "barcode_not_found"
  | "brand_not_read"
  | "brand_not_resolved"
  | "photos_unfinished"
  | "name_not_read"
  | "name_not_found"
  | "name_ambiguous"
  | "name_weak"
  | "color_no_hex"
  | "color_not_confirmed"
  | "unknown";

export interface ScanResult {
  verdict: ScanVerdict;
  /** Null for a clean match. */
  stage: CaptureFailureStage | null;
  /** The catalog brand, else the brand text the label reader produced. Never text a user typed. */
  brand: string | null;
  brandSource: string | null;
  frames: number;
}

/** A session that just got its first outcome (`recordCaptureOutcome`, the stale-session sweep). */
export interface EndedCaptureSession {
  captureId: string;
  outcome: CaptureSessionOutcome;
  endedAt: Date | string;
  metadata: Record<string, unknown> | null;
}

const MAX_BRAND_CHARS = 80;
const EVAL_SOURCE = "bottle-eval";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The resolver patch for a verdict reached from the user's own answer: the verdict the photos got
 * is kept under `previous`, so a typed name does not turn a failed scan into a clean match. An answer
 * also ends the photos, so that verdict is marked finalized: a photo taken after finalize asked its
 * question stores one that is not, with a prompt that would read as `unfinished`.
 */
export function keepPhotoVerdict(
  metadata: Record<string, unknown> | null,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const stored = toRecord(metadata?.resolver);
  if (Object.keys(stored).length === 0) return patch;
  const photos = stored.previous ? toRecord(stored.previous) : stored;
  const finalizedAt = photos.finalizedAt ?? new Date().toISOString();
  return { ...patch, resolver: { ...toRecord(patch.resolver), previous: { ...photos, finalizedAt } } };
}

function verdictOf(
  resolver: Record<string, unknown>,
  metadata: Record<string, unknown>,
  outcome: CaptureSessionOutcome | null
): ScanVerdict {
  const step = text(resolver.step) ?? "";
  const pending = resolver.finalizedAt ? null : readLastNextFrame(metadata);
  if (step.startsWith("matched_")) {
    // With a required photo still to come the match was provisional and not shown yet. A saved one was
    // shown: the clients can compare early, and the stored prompt stays.
    const saved = outcome === "added" || outcome === "wishlisted";
    return pending && !pending.optional && !saved ? "unfinished" : "matched";
  }
  // The box and a second look at the glass are extras: clients compare without waiting for them.
  if (pending && pending.surface !== "box" && pending.reason !== "tie_break") return "unfinished";
  if (step === "needs_user_candidate_selection") return "ask";
  if (step === "create_card") return "not_in_catalog";
  if (step === "needs_brand_and_shade" || step === "unmatched_after_resolver") return "unmatched";
  return "unknown";
}

function stageOf(resolver: Record<string, unknown>, verdict: ScanVerdict): CaptureFailureStage {
  if (typeof resolver.version !== "string" || !BRAND_FIRST_RESOLVER_VERSIONS.includes(resolver.version)) return "unknown";
  const audit = toRecord(resolver.audit);
  const evidence = toRecord(audit.evidence);
  const brand = toRecord(resolver.brand);
  const brandText = text(toRecord(evidence.brandRead).text) ?? text(evidence.brand);
  const nameText = text(evidence.shadeName) ?? text(evidence.shadeNameListed) ?? text(evidence.shadeNamePick);
  const surfaces = toRecord(evidence.surfaces);

  const bottlePhotographed = ["front", "bottom", "glass"].some((surface) => Number(surfaces[surface]) > 0);
  const labelRead = nameText !== null || toRecord(evidence.brandRead).text !== undefined;
  if (text(evidence.gtin) && !bottlePhotographed && !labelRead) return "barcode_not_found";

  if (text(brand.brandId) === null) return text(brand.name) || brandText ? "brand_not_resolved" : "brand_not_read";
  if (verdict === "unfinished") return "photos_unfinished";

  const nameRead = nameText !== null || Boolean(toRecord(audit.nameRules).ocr);
  if (verdict === "not_in_catalog") return nameRead ? "name_not_found" : "name_not_read";
  if (verdict !== "ask") return "unknown";

  // The pick list: why its first shade was not simply matched (`decideBottleResolution`).
  const top = toRecord(Array.isArray(resolver.top5) ? resolver.top5[0] : null);
  const nameScore = finite(top.nameScore);
  const distance = finite(top.colorDistance);
  if (resolver.method === "color" || nameScore === null) return "name_not_read";
  const thresholds = toRecord(audit.thresholds);
  const limit = (key: "match" | "question" | "colorHigh") => finite(thresholds[key]) ?? BOTTLE_RESOLVER_THRESHOLDS[key];
  if (nameScore < limit("question")) return "name_weak";
  if (nameScore < limit("match")) {
    if (distance === null) return "color_no_hex";
    if (distance > limit("colorHigh")) return "color_not_confirmed";
  }
  // Name (and color) were good enough, so a veto asked: a name read only in part, or other evidence
  // (a tie, the front's name, a vendor code, the OCR lines) that points at another shade.
  return evidence.shadeNameIncomplete === true && !text(evidence.shadeNameListed) ? "name_weak" : "name_ambiguous";
}

/** The brand to report. Only a catalog name or the reader's text: typed text that is no catalog brand is left out. */
function brandOf(resolver: Record<string, unknown>): Pick<ScanResult, "brand" | "brandSource"> {
  const brand = toRecord(resolver.brand);
  const source = text(brand.source);
  if (text(brand.brandId)) return { brand: text(brand.name), brandSource: source };
  if (source) return { brand: null, brandSource: source };
  const read = toRecord(toRecord(toRecord(resolver.audit).evidence).brandRead);
  const readText = read.source === "pipeline" ? text(read.text) : null;
  return { brand: readText?.replace(/\s+/g, " ").slice(0, MAX_BRAND_CHARS) ?? null, brandSource: readText ? "read" : null };
}

/** Pure: what a session's photos came to, or null when it took no photo or is a bottle-eval run. */
export function describeScan(
  metadata: Record<string, unknown> | null,
  outcome: CaptureSessionOutcome | null = null
): ScanResult | null {
  const session = toRecord(metadata);
  if (session.source === EVAL_SOURCE) return null;
  const stored = toRecord(session.resolver);
  const resolver = stored.previous ? toRecord(stored.previous) : stored;
  const received = finite(toRecord(toRecord(session.pipeline).ingest).framesReceived) ?? 0;
  const frames = finite(toRecord(resolver.audit).frameCount) ?? received;
  if (frames === 0) return null;
  const verdict = verdictOf(resolver, session, outcome);
  return { verdict, stage: verdict === "matched" ? null : stageOf(resolver, verdict), ...brandOf(resolver), frames };
}

/**
 * Report a session that just ended. Call it after the transaction commits, with the `ended` of the
 * write that gave the session its first outcome: that happens once per session, whatever is
 * retried or recorded later, so the event is sent at most once per scan. Never throws: the save it
 * follows is already committed.
 */
export function reportScanEnded(ended: EndedCaptureSession | null | undefined): void {
  if (!ended) return;
  try {
    const scan = describeScan(ended.metadata, ended.outcome);
    if (!scan?.stage) return;
    trackEvent("capture.stage_failed", {
      captureId: ended.captureId,
      stage: scan.stage,
      verdict: scan.verdict,
      brand: scan.brand,
      brandSource: scan.brandSource,
      outcome: ended.outcome,
      frames: scan.frames,
      endedAt: new Date(ended.endedAt).toISOString(),
    });
  } catch {
    // Telemetry must not fail a finished save.
  }
}
