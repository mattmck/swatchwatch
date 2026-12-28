/**
 * New names for saved looks that the account has not taken yet (#1043, web: the pending list of
 * `lib/looks-saved.ts`). Kept per user under the API cache's prefix, so sign-out wipes them, but without its expiry: only this
 * device has them. Each is sent again whenever the saved looks are loaded, until the account has it, the
 * user chooses another, or the account no longer has the look or refuses the name. Pure.
 */
import { normalizeLookName, type SavedLook } from "swatchwatch-shared";

/** `api-cache` key (scope = user id). */
export const LOOK_NAMES_CACHE_KEY = "look-names";

/** The waiting names, by look key. */
export type LookNames = Readonly<Record<string, string>>;

/** A stored value; anything unusable is left out. */
export function parseLookNames(value: unknown): LookNames {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, raw]) => {
      const name = normalizeLookName(raw);
      return name ? [[id, name]] : [];
    }),
  );
}

export function withName(names: LookNames, id: string, name: string): LookNames {
  return { ...names, [id]: name };
}

export function withoutName(names: LookNames, id: string): LookNames {
  return Object.fromEntries(Object.entries(names).filter(([other]) => other !== id));
}

/** What is still worth sending once the account holds `looks`: a name it has, or for a look it no longer has, is over. */
export function namesToSend(names: LookNames, looks: readonly Pick<SavedLook, "id" | "name">[]): LookNames {
  const has = new Map(looks.map((look) => [look.id, look.name]));
  return Object.fromEntries(Object.entries(names).filter(([id, name]) => has.has(id) && has.get(id) !== name));
}

/** The account's looks under their latest names. */
export function withNames(looks: readonly SavedLook[], names: LookNames): SavedLook[] {
  return looks.map((look) => (look.id in names ? { ...look, name: names[look.id] } : look));
}
