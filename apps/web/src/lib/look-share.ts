import { describeLook, stepColorWord, type PublicLookResponse, type PublicLookStep } from "swatchwatch-shared";
import { templateOfLook, LOOK_FINISH_LABELS, LOOK_MOOD_LABELS, LOOK_OCCASION_LABELS, type Look } from "./looks";
import { shoppingListText, type DetailStep } from "./looks-detail";

/**
 * Pure helpers for shareable looks: the owner's Share link dialog on `/polishes/looks` and the
 * public `/l/?token=…` page. Like the shared wishlist (`lib/wishlist-share.ts`), the web app is a
 * static export, so the token travels as a query parameter.
 *
 * The public payload carries no free text from the saved look: the page names the look and its
 * steps from its template (`templateOfLook`: built in, a trend set's, or told from the look's own style
 * and colors), describes it from the colors shown (`describeLook`), and the brand/shade names come from the catalog.
 */
const ROLE_LABELS: Record<PublicLookStep["role"], string> = { base: "Base", accent: "Accent", topper: "Topper" };

type ShownSteps = readonly Pick<PublicLookStep, "role" | "hex">[];

/** The template's `nth` step of a role, or undefined. */
function templateStep(templateId: string, role: PublicLookStep["role"], nth: number, steps: ShownSteps) {
  return templateOfLook(templateId, steps)?.steps.filter((s) => s.role === role)[nth];
}

/** The look's name from its template, or a generic one for an unknown template. */
export function publicLookName(templateId: string, steps: ShownSteps = []): string {
  return templateOfLook(templateId, steps)?.name ?? "A nail look";
}

/** The heading of a message with the link. Never the owner's own name for the look, also when its template is retired. */
export function lookShareTitle(look: { templateId: string; steps: ShownSteps }): string {
  const title = templateOfLook(look.templateId, look.steps)?.name;
  return title ? `${title}, a nail look` : "A nail look";
}

/**
 * "Copy list": what is still to add, to paste into a message. Under the look's own title, never the
 * owner's name for it, like everything that leaves the app.
 */
export function copiedShoppingList(look: Pick<Look, "templateId" | "steps">): string {
  return shoppingListText({ name: publicLookName(look.templateId, look.steps), steps: look.steps });
}

/** The look in words, from the colors on the page; empty without a base. */
export function publicLookDescription(templateId: string, steps: ShownSteps): string {
  return describeLook(publicSteps(templateId, steps));
}

/** "Sam's look" / "A SwatchWatch look": the line above the look's name. */
export function publicLookOwnerLine(displayName: string | null | undefined): string {
  const name = displayName?.trim();
  return name ? `Shared by ${name}` : "Shared from SwatchWatch";
}

/** "Date night · Bold · Holo" from the public vibe. */
export function publicLookVibeLine(vibe: PublicLookResponse["vibe"]): string {
  const parts = [LOOK_OCCASION_LABELS[vibe.occasion], LOOK_MOOD_LABELS[vibe.mood]];
  if (vibe.finish) parts.push(LOOK_FINISH_LABELS[vibe.finish]);
  return parts.filter(Boolean).join(" · ");
}

/**
 * A step's label: the template's label for the `nth` step of that role ("Accent nail", then "Tip"
 * for a look's second accent), else the role.
 */
export function publicStepLabel(templateId: string, role: PublicLookStep["role"], nth = 0, steps: ShownSteps = []): string {
  return templateStep(templateId, role, nth, steps)?.label ?? ROLE_LABELS[role];
}

/** Each step with its label and its set's name for the color, counting repeated roles in order (a look can have two accents). */
function publicSteps(templateId: string, steps: ShownSteps) {
  const seen: Partial<Record<PublicLookStep["role"], number>> = {};
  return steps.map(({ role, hex }) => {
    const nth = seen[role] ?? 0;
    seen[role] = nth + 1;
    const wanted = templateStep(templateId, role, nth, steps);
    return { role, hex, label: wanted?.label ?? ROLE_LABELS[role], targetHex: wanted?.hex, targetName: wanted?.colorName };
  });
}

/**
 * The public steps as the Details drawer's step shape, so the page shows the same application
 * order and finish notes (`applicationOrder`, `finishNotes`). A color-chip step (no catalog polish)
 * reads as "any pale pink shade", or by its set's name for the color.
 */
export function publicLookDetailSteps(look: PublicLookResponse): DetailStep[] {
  const known = publicSteps(look.templateId, look.steps);
  return look.steps.map((step, index) => ({
    role: step.role,
    label: known[index].label,
    targetHex: step.hex,
    targetName: stepColorWord(known[index]),
    polish: step.brand && step.name ? { brand: step.brand, name: step.name, finishes: step.finishes } : null,
  }));
}

/** Short privacy note shown in the owner's Share link dialog. */
export const LOOK_SHARE_PRIVACY_NOTE =
  "Anyone with the link can see this look's colors and, for catalog polishes, the brand, shade, finish and picture, " +
  "plus the display name you choose. They can't see your email, the name you gave the look, which polishes you " +
  "own, your notes, prices or the rest of your collection; polishes you added that aren't in the shared catalog show as a color only. " +
  "Search engines are asked not to index the page. Turn the link off at any time and it stops working " +
  "immediately; deleting the saved look deletes the link too.";
