/**
 * A saved look (`/api/looks`) as both apps show it (#724, #1015, #1045, #1088): what is kept of a look, what it says
 * about itself in the list, and the look again when it is opened.
 */
import { dayText } from "../manis/days";
import type { SavedLook, SavedLookStep, SkinDepth, SkinTone, SkinUndertone } from "../types/looks";
import { savedLookKey, SKIN_DEPTHS, SKIN_UNDERTONES } from "../types/looks";
import type { Polish } from "../types/polish";
import { describeLook } from "./describe";
import { applicationOrder, type ApplicationStep } from "./detail";
import { LOOK_MOOD_LABELS, LOOK_OCCASION_LABELS, type Look, type LookStep, type Vibe } from "./recommend";
import { skinToneFrom } from "./skin-tone";
import { templateOfLook } from "./trends/templates";

/** The snapshot `POST /api/looks` stores: only what is needed to show the look again and re-wear it. `id` is the look key. */
export function toSavedLook(look: Look, vibe: Vibe, now: Date): SavedLook {
  const steps: SavedLookStep[] = look.steps.map((step) => ({
    role: step.role,
    label: step.label,
    hex: step.hex,
    source: step.source,
    ...(step.polish ? { shadeId: step.polish.id, brand: step.polish.brand, name: step.polish.name } : {}),
  }));
  return {
    id: savedLookKey(look.templateId, steps),
    templateId: look.templateId,
    name: look.name,
    savedAt: now.toISOString(),
    vibe,
    steps,
  };
}

/**
 * Newest first, deduped by id. Nothing is cut here: only the API knows whether the account is full, and it asks
 * which look to replace.
 */
export function addSavedLook(list: readonly SavedLook[], look: SavedLook): SavedLook[] {
  return [look, ...list.filter((l) => l.id !== look.id)];
}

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

/** `locale` of the dates; left out, the device's own. */
export function savedLookFacts(saved: SavedLook, locale?: string): SavedLookFacts {
  const template = templateOfLook(saved.templateId, saved.steps);
  const renamed = template !== undefined && template.name !== saved.name;
  const vibe = `${LOOK_OCCASION_LABELS[saved.vibe.occasion]} · ${LOOK_MOOD_LABELS[saved.vibe.mood]}`;
  const { worn } = saved;
  const times = !worn ? null : worn.count === 1 ? "Worn once, on" : `Worn ${worn.count === 2 ? "twice" : `${worn.count} times`}, last on`;
  return {
    // A set's look is titled "<set>: <style>", so the title says the set.
    from: template?.setTitle ? (renamed ? template.name : "Trending now") : renamed ? `${template.name} · ${vibe}` : vibe,
    saved: `Saved ${dayText(saved.savedAt, locale)}`,
    worn: worn && times ? `${times} ${dayText(worn.lastOn, locale)}` : null,
  };
}

/** How to apply a saved look; a polish that is not loaded is named as it was when saved. */
export function savedLookOrder(look: OpenedLook): ApplicationStep[] {
  return applicationOrder({ steps: look.steps.map((s) => ({ ...s, polish: s.polish ?? s.savedAs })) });
}

// ── A name of the user's own ─────────────────────────────────

/**
 * Of the names `waiting` on this device, those worth sending once the account holds `account`: a name it has,
 * or for a look it no longer has, is over.
 */
export function namesToSend<N extends Pick<SavedLook, "id" | "name">>(
  waiting: readonly N[],
  account: readonly Pick<SavedLook, "id" | "name">[]
): N[] {
  const has = new Map(account.map((look) => [look.id, look.name]));
  return waiting.filter((look) => has.has(look.id) && has.get(look.id) !== look.name);
}

/**
 * What a rename that failed leaves. `refused`: the API does not take this name, or has no such look; the look
 * keeps the name it has. `waiting`: anything else, a lost answer too. The name the user typed stays on this
 * device, in place of an older one that was waiting, and is sent again until the account has it.
 */
export function failedRename(error: unknown): "refused" | "waiting" {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return status === 400 || status === 404 ? "refused" : "waiting";
}

// ── The remembered skin tone ─────────────────────────────────

/** A stored skin tone; anything unusable is "no skin tone". */
export function parseSkinTone(value: unknown): SkinTone | null {
  if (typeof value !== "object" || value === null) return null;
  const { undertone, depth } = value as Record<string, unknown>;
  return skinToneFrom(
    (SKIN_UNDERTONES as readonly unknown[]).includes(undertone) ? (undertone as SkinUndertone) : null,
    (SKIN_DEPTHS as readonly unknown[]).includes(depth) ? (depth as SkinDepth) : null
  );
}
