import type { CaptureCheckCandidate, CaptureCheckResponse, CaptureStatusResponse } from "swatchwatch-shared";
import type { EvalSample, EvalSummary, FailureStage, Outcome, SampleResult } from "./types";

/** Every outcome, in report order. */
export const OUTCOMES: readonly Outcome[] = [
  "matched_correct",
  "matched_wrong",
  "asked_has_correct",
  "asked_no_correct",
  "unmatched",
  "rejected_correct",
  "skipped_no_frames",
  "error",
];

/** Every failure stage, in pipeline order (barcode → brand → pool → name → color), then the rest. */
export const FAILURE_STAGES: readonly FailureStage[] = [
  "barcode_wrong_shade",
  "brand_not_read",
  "brand_not_in_catalog",
  "brand_wrong",
  "candidate_pool_missing_label",
  "name_not_read",
  "name_wrong",
  "name_ambiguous",
  "name_weak",
  "color_no_hex",
  "color_not_confirmed",
  "color_vetoed",
  "color_tie_broke_wrong",
  "false_match_not_in_catalog",
  "label_not_in_catalog_expected",
  "unknown",
];

/** Outcomes that are not a resolver answer: left out of the rates and the median. */
const UNSCORED: ReadonlySet<Outcome> = new Set<Outcome>(["skipped_no_frames", "error"]);

/** Shade a check candidate resolves to (a SKU's shade; a shade entity's own id), or null. */
export function candidateShadeId(candidate: CaptureCheckCandidate | undefined | null): number | null {
  if (!candidate) return null;
  const raw = candidate.shadeId ?? (candidate.entityType === "shade" ? candidate.entityId : null);
  if (raw === null || raw === undefined) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Pure: score one check answer against the sample's label. Reads the resolver verdict
 * (`check.outcome`) and compares shades (`match.shadeId`, `candidates[].shadeId`), so a SKU of the
 * right shade counts as right. `check.status` is the stored session status, which `check` never
 * changes, so it is not read. Never returns `skipped_no_frames` or `error` (the CLI sets those).
 */
export function classifyOutcome(
  sample: Pick<EvalSample, "shadeId">,
  check: Pick<CaptureCheckResponse, "outcome" | "match" | "candidates">
): Outcome {
  if (sample.shadeId === null) {
    return check.outcome === "matched" ? "matched_wrong" : "rejected_correct";
  }
  switch (check.outcome) {
    case "matched":
      return candidateShadeId(check.match ?? check.candidates?.[0]) === sample.shadeId
        ? "matched_correct"
        : "matched_wrong";
    case "needs_question":
      return (check.candidates ?? []).some((candidate) => candidateShadeId(candidate) === sample.shadeId)
        ? "asked_has_correct"
        : "asked_no_correct";
    default:
      return "unmatched";
  }
}

/** `metadata.resolver.modelCalls` of a capture status read, when it is a finite number; else `null`. */
export function modelCallsFromStatus(status: Pick<CaptureStatusResponse, "metadata">): number | null {
  const resolver = status.metadata?.resolver;
  if (typeof resolver !== "object" || resolver === null) return null;
  const calls = (resolver as { modelCalls?: unknown }).modelCalls;
  return typeof calls === "number" && Number.isFinite(calls) ? calls : null;
}

/** `metadata.resolver.labelDeployments` of a capture status read; empty when absent. */
export function labelDeploymentsFromStatus(status: Pick<CaptureStatusResponse, "metadata"> | null): string[] {
  const resolver = status?.metadata?.resolver;
  if (typeof resolver !== "object" || resolver === null) return [];
  const names = (resolver as { labelDeployments?: unknown }).labelDeployments;
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
}

/** A zero count for every outcome. */
function emptyCounts(): Record<Outcome, number> {
  return Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])) as Record<Outcome, number>;
}

/** A zero count for every failure stage. */
function emptyStageCounts(): Record<FailureStage, number> {
  return Object.fromEntries(FAILURE_STAGES.map((stage) => [stage, 0])) as Record<FailureStage, number>;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Pure: totals per outcome, per brand and per finish family, plus the rates. Rates are over the
 * scored catalog samples (skipped and errored samples are counted per outcome but left out of the
 * rates, the medians and the resolver-audit columns). Model calls average only the scored samples
 * that reported a number; the create-card rate is over the scored not-in-catalog samples. Failure
 * stages count every sample with a non-null `failureStage`, in total and per brand.
 */
export function summarize(results: SampleResult[]): EvalSummary {
  const byOutcome = emptyCounts();
  const byBrand: Record<string, Record<Outcome, number>> = {};
  const byFinishFamily: Record<string, Record<Outcome, number>> = {};
  let catalogScored = 0;
  let externalScored = 0;
  let externalCreateCards = 0;
  const scoredMs: number[] = [];
  const scoredFrames: number[] = [];
  const modelCalls: number[] = [];
  // No prototype: a deployment may be named like an inherited property ("constructor").
  const byLabelDeployment: Record<string, number> = Object.create(null);
  const byFailureStage = emptyStageCounts();
  const byBrandFailureStage: Record<string, Record<FailureStage, number>> = {};

  for (const result of results) {
    if (result.failureStage) {
      byFailureStage[result.failureStage] += 1;
      (byBrandFailureStage[result.brand] ??= emptyStageCounts())[result.failureStage] += 1;
    }
    for (const name of result.labelDeployments) byLabelDeployment[name] = (byLabelDeployment[name] ?? 0) + 1;
    byOutcome[result.outcome] += 1;
    const brandCounts = (byBrand[result.brand] ??= emptyCounts());
    brandCounts[result.outcome] += 1;
    (byFinishFamily[result.finishFamily] ??= emptyCounts())[result.outcome] += 1;
    if (UNSCORED.has(result.outcome)) continue;
    scoredMs.push(result.ms);
    scoredFrames.push(result.frames);
    if (result.modelCalls !== null) modelCalls.push(result.modelCalls);
    if (result.inCatalog) {
      catalogScored += 1;
    } else {
      externalScored += 1;
      if (result.createCard) externalCreateCards += 1;
    }
  }

  const rate = (count: number) => (catalogScored === 0 ? 0 : count / catalogScored);
  return {
    samples: results.length,
    byOutcome,
    matchRate: rate(byOutcome.matched_correct),
    askRate: rate(byOutcome.asked_has_correct + byOutcome.asked_no_correct),
    falseConfident: byOutcome.matched_wrong,
    medianMs: median(scoredMs),
    byBrand,
    byFinishFamily,
    modelCalls: { mean: mean(modelCalls), median: median(modelCalls), samples: modelCalls.length },
    byLabelDeployment,
    medianFramesNeeded: median(scoredFrames),
    createCardRate: externalScored === 0 ? 0 : externalCreateCards / externalScored,
    byFailureStage,
    byBrandFailureStage,
  };
}
