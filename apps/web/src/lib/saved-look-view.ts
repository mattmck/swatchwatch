import { describeLook, type Polish, type SavedLook } from "swatchwatch-shared";
import { applicationOrder, type ApplicationStep } from "./looks-detail";
import { LOOK_MOOD_LABELS, LOOK_OCCASION_LABELS, templateOfLook, type Look, type LookStep } from "./looks";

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

/** The name a saved look has without one of the user's own. */
export function templateNameOf(saved: Pick<SavedLook, "templateId" | "steps" | "name">): string {
  return templateOfLook(saved.templateId, saved.steps)?.name ?? saved.name;
}

/** What tells one saved look from another in the list, beside its name and colors. */
export interface SavedLookFacts {
  /** "Everyday · Soft" or the trend set, after the look's own title when the user renamed it. */
  from: string;
  /** "Saved Dec 27, 2026". */
  saved: string;
  /** "Worn twice, last on Dec 24, 2026", or null. */
  worn: string | null;
}

/** A calendar day (`YYYY-MM-DD`) or a moment (ISO), as "Dec 27, 2026". */
const inDays = (iso: string) => {
  const isDay = iso.length === 10;
  return new Date(isDay ? `${iso}T00:00:00Z` : iso).toLocaleDateString(undefined, { dateStyle: "medium", ...(isDay ? { timeZone: "UTC" } : {}) });
};

export function savedLookFacts(saved: SavedLook): SavedLookFacts {
  const template = templateOfLook(saved.templateId, saved.steps);
  const renamed = template !== undefined && template.name !== saved.name;
  const vibe = `${LOOK_OCCASION_LABELS[saved.vibe.occasion]} · ${LOOK_MOOD_LABELS[saved.vibe.mood]}`;
  const { worn } = saved;
  const times = !worn ? null : worn.count === 1 ? "Worn once, on" : `Worn ${worn.count === 2 ? "twice" : `${worn.count} times`}, last on`;
  return {
    // A set's look is titled "<set>: <style>", so the title says the set.
    from: template?.setTitle ? (renamed ? template.name : "Trending now") : renamed ? `${template.name} · ${vibe}` : vibe,
    saved: `Saved ${inDays(saved.savedAt)}`,
    worn: worn && times ? `${times} ${inDays(worn.lastOn)}` : null,
  };
}

/** How to apply a saved look; a polish that is not loaded is named as it was when saved. */
export function savedLookOrder(look: OpenedLook): ApplicationStep[] {
  return applicationOrder({ steps: look.steps.map((s) => ({ ...s, polish: s.polish ?? s.savedAs })) });
}
