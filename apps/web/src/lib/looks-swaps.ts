import type { ManicurePolishRole, Polish } from "swatchwatch-shared";
import { applyStepSwap, maniEntriesForLook, type Look } from "./looks";
import type { ReadableParams } from "./polish-list-url";

/**
 * Swaps on `/polishes/looks`, kept in the URL (`?swap=<template>.<step>.<polish id>`, several joined
 * by `_`). They name what the user chose rather than hold a finished look, so they are put on again
 * when catalog rows arrive and after a trip to a polish page. They belong to one vibe and seed: a new
 * vibe or Shuffle writes a URL without them.
 */
export interface LookSwap {
  templateId: string;
  /** `stepSlug` of the step's label, which is unique within a template. */
  step: string;
  polishId: string;
}

const SWAP_PART = /^([a-z0-9-]{1,40})\.([a-z0-9-]{1,40})\.([1-9]\d{0,17})$/;
const MAX_SWAPS = 24;

export function stepSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function parseLookSwaps(params: ReadableParams): LookSwap[] {
  return (params.get("swap") ?? "")
    .split("_")
    .slice(0, MAX_SWAPS)
    .flatMap((part) => {
      const match = SWAP_PART.exec(part);
      return match ? [{ templateId: match[1], step: match[2], polishId: match[3] }] : [];
    });
}

export function formatLookSwaps(swaps: readonly LookSwap[]): string {
  return swaps.map((s) => `${s.templateId}.${s.step}.${s.polishId}`).join("_");
}

/**
 * The swaps after choosing `polish` for a step. `recommended` is the look before any swap: choosing
 * its own polish again takes the swap off.
 */
export function withLookSwap(swaps: readonly LookSwap[], recommended: Look, stepIndex: number, polish: Pick<Polish, "id">): LookSwap[] {
  const step = recommended.steps[stepIndex];
  if (!step) return [...swaps];
  const slug = stepSlug(step.label);
  const others = swaps.filter((s) => s.templateId !== recommended.templateId || s.step !== slug);
  if (step.polish?.id === polish.id) return others;
  return [...others, { templateId: recommended.templateId, step: slug, polishId: polish.id }];
}

/**
 * The recommended looks with the user's swaps on. The recommended polish becomes the first swap
 * offered, also when it is one to buy, so every swap can be undone. A swap whose polish the user no
 * longer owns, or whose step the look does not have, changes nothing.
 */
export function applyLookSwaps(looks: readonly Look[], swaps: readonly LookSwap[], owned: ReadonlyMap<string, Polish>): Look[] {
  return looks.map((look) =>
    swaps.reduce((current, swap) => {
      if (swap.templateId !== look.templateId) return current;
      const index = look.steps.findIndex((s) => stepSlug(s.label) === swap.step);
      const recommended = look.steps[index];
      const polish = owned.get(swap.polishId);
      if (!recommended || !polish || recommended.polish?.id === polish.id) return current;
      const next = applyStepSwap(current, index, polish);
      const alternatives = [...(recommended.polish ? [recommended.polish] : []), ...recommended.alternatives.filter((a) => a.id !== polish.id)];
      return { ...next, steps: next.steps.map((s, i) => (i === index ? { ...s, alternatives } : s)) };
    }, look)
  );
}

/** Owned steps as mani-log entries, each polish once per role (two accents can end up the same). */
export function wearEntries(look: Pick<Look, "steps">): { shadeId: string; role: ManicurePolishRole }[] {
  const seen = new Set<string>();
  return maniEntriesForLook(look).filter(({ shadeId, role }) => {
    const key = `${shadeId}:${role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
