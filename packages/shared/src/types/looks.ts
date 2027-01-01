/**
 * Looks (`/polishes/looks`, `docs/looks-experience-plan.md`): the vibe vocabulary and saved looks.
 *
 * The recommender itself runs in the web app (`apps/web/src/lib/looks.ts`); what lives here is
 * what the API also needs: the vibe enums and the saved-look shape stored in `user_look`
 * (`GET/POST/PATCH/DELETE /api/looks`). A saved look is an opaque display snapshot the client sends and
 * the API returns to its owner as-is (never joined to shades), validated by
 * `validateSavedLookInput` on both sides.
 */

export const LOOK_OCCASIONS = ["work", "date", "party", "everyday", "formal"] as const;
export const LOOK_MOODS = ["soft", "bold", "edgy", "playful"] as const;
export const LOOK_FINISHES = ["gloss", "matte", "chrome", "holo", "flake", "sheer"] as const;
export const LOOK_STEP_ROLES = ["base", "accent", "topper"] as const;
export const LOOK_STEP_SOURCES = ["owned", "catalog", "template"] as const;

export type LookOccasion = (typeof LOOK_OCCASIONS)[number];
export type LookMood = (typeof LOOK_MOODS)[number];
export type LookFinish = (typeof LOOK_FINISHES)[number];
export type LookStepRole = (typeof LOOK_STEP_ROLES)[number];
/** Where a step's polish comes from: your collection, the catalog (to buy), or just the template color. */
export type LookStepSource = (typeof LOOK_STEP_SOURCES)[number];

export const SKIN_UNDERTONES = ["cool", "neutral", "warm"] as const;
export const SKIN_DEPTHS = ["fair", "light", "medium", "tan", "deep"] as const;
export type SkinUndertone = (typeof SKIN_UNDERTONES)[number];
export type SkinDepth = (typeof SKIN_DEPTHS)[number];

/**
 * Optional skin-tone input for the Looks recommender: a soft preference, never a filter.
 * `neutral` / `medium` express no preference on their axis. Rule: `looks/skin-tone.ts`.
 */
export interface SkinTone {
  undertone: SkinUndertone;
  depth: SkinDepth;
}

export interface LookVibe {
  occasion: LookOccasion;
  mood: LookMood;
  /** Finish preference; null = any finish. */
  finish: LookFinish | null;
  /** Only build looks entirely from owned polishes. */
  ownedOnly: boolean;
  /** Skin-tone preference (absent/null = none, today's looks). Kept in saved looks; never in the public share payload. */
  skinTone?: SkinTone | null;
}

/** Most saved looks kept per user. At the limit a new save needs the look to replace (`SavedLooksFullResponse`). */
export const MAX_SAVED_LOOKS = 30;
/** Most steps in a look (Base, Accent, Topper, plus one spare). */
export const MAX_LOOK_STEPS = 4;
/**
 * Largest UTF-8 size of the steps' JSON. The `user_look.steps` CHECK allows 4000 bytes of
 * `jsonb::text` (which adds a space after each `:` and `,`); this leaves room for that, so text
 * within the character limits but heavy in multibyte characters gets a 400, not a DB error.
 */
export const MAX_LOOK_STEPS_BYTES = 3500;

export interface SavedLookStep {
  role: LookStepRole;
  label: string;
  /** `#RRGGBB`, uppercase. */
  hex: string;
  source: LookStepSource;
  /** Shade id of the step's polish (absent for template-only steps). */
  shadeId?: string;
  brand?: string;
  name?: string;
}

/** What the client sends to save a look (`POST /api/looks`). */
export interface SavedLookInput {
  /** Look key, `savedLookKey(templateId, steps)`: the same combo is saved once. */
  id: string;
  templateId: string;
  /** The template's name, or the one its owner gave it (`PATCH /api/looks`). Never on the public page. */
  name: string;
  vibe: LookVibe;
  steps: SavedLookStep[];
}

export interface SavedLook extends SavedLookInput {
  /** ISO timestamp of the (latest) save. */
  savedAt: string;
  /** Manis logged from this look; null when there is none, absent when it is not known. */
  worn?: LookWear | null;
}

export interface LookWear {
  count: number;
  /** `YYYY-MM-DD` of the latest one. */
  lastOn: string;
}

/** Longest name a user can give a saved look (`PATCH /api/looks`). */
export const MAX_LOOK_NAME_LENGTH = 60;

/** Body of `PATCH /api/looks`: name a saved look. Its key, and so its share link, stays. */
export interface SavedLookRenameRequest {
  /** The look's key (`SavedLook.id`). */
  id: string;
  name: string;
}

/** A look's name as typed, tidied to one line without control characters; null when it is empty or too long. */
export function normalizeLookName(raw: unknown, max = MAX_LOOK_NAME_LENGTH): string | null {
  return boundedText(raw, max);
}

/** `GET /api/looks`: the caller's saved looks, newest first. */
export interface SavedLookListResponse {
  looks: SavedLook[];
}

/** `code` of the 409 when the account is at `MAX_SAVED_LOOKS` and the save names no look to replace. */
export const SAVED_LOOKS_FULL_CODE = "saved_looks_full";
/** `code` of the 409 when the look to replace has a live share link and the save does not say to end it. */
export const SAVED_LOOK_SHARED_CODE = "saved_look_shared";

/** A saved look that could make room for a new one. */
export interface SavedLookReplaceOption {
  id: string;
  name: string;
  savedAt: string;
  /** It has a live share link, which would stop working. */
  shared: boolean;
}

/**
 * 409 of `POST /api/looks`: nothing was saved or removed. Send the save again with
 * `?replace=<id>`, plus `&endShare=1` for a look that is shared.
 */
export interface SavedLooksFullResponse {
  error: string;
  code: typeof SAVED_LOOKS_FULL_CODE | typeof SAVED_LOOK_SHARED_CODE;
  /** Every saved look of the caller, oldest first. */
  looks: SavedLookReplaceOption[];
}

/** `<templateId>:<shadeId or "-" per step>`, e.g. `office-neutral:12,-`. */
export function savedLookKey(templateId: string, steps: readonly Pick<SavedLookStep, "shadeId">[]): string {
  return `${templateId}:${steps.map((s) => s.shadeId ?? "-").join(",")}`;
}

const LOOK_KEY_RE = /^[a-z0-9-]{1,40}:[\d,-]{1,119}$/;

/** Whether `value` can be a look's key (`savedLookKey`). */
export function isSavedLookKey(value: unknown): value is string {
  return typeof value === "string" && LOOK_KEY_RE.test(value);
}

/** Whether any of `shadeIds` is a polish of the look with this key. A mani with none of them is not that look. */
export function hasPolishOfLook(lookKey: string, shadeIds: readonly (string | number)[]): boolean {
  const inLook = new Set(lookKey.split(":")[1]?.split(","));
  return shadeIds.some((id) => inLook.has(String(id)));
}

const LIMITS = { label: 40, name: 80, brand: 120, shadeName: 160 } as const;
const TEMPLATE_ID_RE = /^[a-z0-9-]{1,40}$/;
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const SHADE_ID_RE = /^[1-9]\d{0,17}$/;

export type SavedLookValidation = { ok: true; look: SavedLookInput } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** Text on one line. Control characters go too: Postgres refuses a NUL, in text and in JSON. */
function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return line.length >= 1 && line.length <= max ? line : null;
}

function validateStep(raw: unknown, index: number): SavedLookStep | string {
  if (!isRecord(raw)) return `steps[${index}] must be an object`;
  if (!oneOf(LOOK_STEP_ROLES, raw.role)) return `steps[${index}].role is invalid`;
  if (!oneOf(LOOK_STEP_SOURCES, raw.source)) return `steps[${index}].source is invalid`;
  const label = boundedText(raw.label, LIMITS.label);
  if (!label) return `steps[${index}].label must be 1–${LIMITS.label} characters`;
  if (typeof raw.hex !== "string" || !HEX_RE.test(raw.hex)) return `steps[${index}].hex must be #RRGGBB`;
  const step: SavedLookStep = { role: raw.role, label, hex: raw.hex.toUpperCase(), source: raw.source };
  if (raw.shadeId !== undefined) {
    if (typeof raw.shadeId !== "string" || !SHADE_ID_RE.test(raw.shadeId)) return `steps[${index}].shadeId is invalid`;
    step.shadeId = raw.shadeId;
  }
  if (raw.brand !== undefined) {
    const brand = boundedText(raw.brand, LIMITS.brand);
    if (!brand) return `steps[${index}].brand must be 1–${LIMITS.brand} characters`;
    step.brand = brand;
  }
  if (raw.name !== undefined) {
    const name = boundedText(raw.name, LIMITS.shadeName);
    if (!name) return `steps[${index}].name must be 1–${LIMITS.shadeName} characters`;
    step.name = name;
  }
  return step;
}

function validateVibe(raw: unknown): LookVibe | null {
  if (!isRecord(raw)) return null;
  if (!oneOf(LOOK_OCCASIONS, raw.occasion) || !oneOf(LOOK_MOODS, raw.mood)) return null;
  if (raw.finish !== null && !oneOf(LOOK_FINISHES, raw.finish)) return null;
  if (typeof raw.ownedOnly !== "boolean") return null;
  const vibe: LookVibe = { occasion: raw.occasion, mood: raw.mood, finish: raw.finish, ownedOnly: raw.ownedOnly };
  // Optional, so snapshots saved before skin tone existed stay valid; a malformed value is dropped.
  const skin = raw.skinTone;
  if (isRecord(skin) && oneOf(SKIN_UNDERTONES, skin.undertone) && oneOf(SKIN_DEPTHS, skin.depth)) {
    vibe.skinTone = { undertone: skin.undertone, depth: skin.depth };
  }
  return vibe;
}

/**
 * Validate and normalize a saved look (API request body or a stored copy). Unknown fields are
 * dropped, hexes are uppercased, text is trimmed and length-capped, and `id` must equal
 * `savedLookKey(templateId, steps)`.
 */
export function validateSavedLookInput(input: unknown): SavedLookValidation {
  if (!isRecord(input)) return { ok: false, error: "Body must be a JSON object" };
  if (typeof input.templateId !== "string" || !TEMPLATE_ID_RE.test(input.templateId)) {
    return { ok: false, error: "templateId is invalid" };
  }
  const name = boundedText(input.name, LIMITS.name);
  if (!name) return { ok: false, error: `name must be 1–${LIMITS.name} characters` };
  const vibe = validateVibe(input.vibe);
  if (!vibe) return { ok: false, error: "vibe is invalid" };
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > MAX_LOOK_STEPS) {
    return { ok: false, error: `steps must have 1–${MAX_LOOK_STEPS} entries` };
  }
  const steps: SavedLookStep[] = [];
  for (let i = 0; i < input.steps.length; i++) {
    const step = validateStep(input.steps[i], i);
    if (typeof step === "string") return { ok: false, error: step };
    steps.push(step);
  }
  if (new TextEncoder().encode(JSON.stringify(steps)).length > MAX_LOOK_STEPS_BYTES) {
    return { ok: false, error: "steps are too large" };
  }
  const id = savedLookKey(input.templateId, steps);
  if (input.id !== id) return { ok: false, error: "id must be the look key of templateId and steps" };
  return { ok: true, look: { id, templateId: input.templateId, name, vibe, steps } };
}
