/**
 * "Looks with this polish" (#1045, #1088): what is known of the polish a link to Looks names. Each app asks for it and
 * keeps the answer; the web asks again by itself when the connection is back.
 */
import type { Polish } from "../types/polish";

export type IncludedPolish =
  | { status: "none" | "loading" | "error"; polish: null }
  /** There is no such polish for this user. */
  | { status: "gone"; polish: null }
  | { status: "ready"; polish: Polish };

/** What came of asking for the polish `id`; `polish: null` when nothing could be found out. `attempt` counts the tries. */
export interface IncludedPolishAnswer {
  id: string;
  attempt: number;
  polish: Polish | "gone" | null;
}

/** The answer to keep after a request that failed. */
export function unansweredPolish(error: unknown): "gone" | null {
  return (error as { status?: unknown } | null | undefined)?.status === 404 ? "gone" : null;
}

/**
 * From the collection when the user owns it (`owned`, null until that is known), else what was asked for.
 * `asks`: there is something to ask for.
 */
export function includedPolish(
  id: string | null,
  owned: ReadonlyMap<string, Polish> | null,
  answer: IncludedPolishAnswer | null,
  attempt: number
): { view: IncludedPolish; asks: boolean } {
  if (!id) return { view: { status: "none", polish: null }, asks: false };
  const answered = answer?.id === id ? answer : null;
  const found = owned?.get(id) ?? answered?.polish ?? null;
  if (found === "gone") return { view: { status: "gone", polish: null }, asks: false };
  if (found) return { view: { status: "ready", polish: found }, asks: false };
  return { view: { status: answered?.attempt === attempt ? "error" : "loading", polish: null }, asks: owned !== null };
}

/** The `with` parameter of a link to Looks: a polish id, or null for anything else. */
export function includedPolishId(value: string | null | undefined): string | null {
  return value && /^[1-9]\d{0,17}$/.test(value) ? value : null;
}
