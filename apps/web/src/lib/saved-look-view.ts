import { describeLook, type Polish, type SavedLook } from "swatchwatch-shared";
import { applicationOrder, type ApplicationStep } from "./looks-detail";
import { templateOfLook, type Look, type LookStep } from "./looks";

/** A saved look's step: today's polish row when it is known, plus the names kept when it was saved. */
export interface OpenedLookStep extends LookStep {
  savedAs: { brand: string; name: string } | null;
}
export interface OpenedLook extends Omit<Look, "steps"> {
  steps: OpenedLookStep[];
}

/** Shade ids of a saved look that are not in `known`, to look up. */
export function unknownShadeIds(look: Pick<SavedLook, "steps">, known: ReadonlyMap<string, Polish>): string[] {
  return [...new Set(look.steps.flatMap((s) => (s.shadeId && !known.has(s.shadeId) ? [s.shadeId] : [])))];
}

/**
 * A saved look as a look again. Ownership is today's (`status` of the polish row), not what it was
 * when the look was saved: a polish bought since counts, one that is gone does not. The saved color
 * stays, since that is what the user saved.
 */
export function openSavedLook(saved: SavedLook, polishes: ReadonlyMap<string, Polish>): OpenedLook {
  const template = templateOfLook(saved.templateId, saved.steps);
  const steps = saved.steps.map((step): OpenedLookStep => {
    const polish = (step.shadeId && polishes.get(step.shadeId)) || null;
    const wanted = template?.steps.find((s) => s.role === step.role && s.label === step.label);
    return {
      role: step.role,
      label: step.label,
      targetHex: wanted?.hex ?? step.hex,
      ...(wanted?.colorName ? { targetName: wanted.colorName } : {}),
      hex: step.hex,
      polish,
      source: polish ? (polish.status === "owned" ? "owned" : "catalog") : "template",
      distance: null,
      alternatives: [],
      savedAs: step.brand && step.name ? { brand: step.brand, name: step.name } : null,
    };
  });
  const ownedSteps = steps.filter((s) => s.source === "owned").length;
  return {
    templateId: saved.templateId,
    name: saved.name,
    // From the colors that were saved, so it is as true as on that day.
    description: describeLook(steps),
    difficulty: template?.difficulty ?? "easy",
    minutes: template?.minutes ?? 0,
    steps,
    ownedSteps,
    missingSteps: steps.length - ownedSteps,
  };
}

/** How to apply a saved look; a polish that is not loaded is named as it was when saved. */
export function savedLookOrder(look: OpenedLook): ApplicationStep[] {
  return applicationOrder({ steps: look.steps.map((s) => ({ ...s, polish: s.polish ?? s.savedAs })) });
}
