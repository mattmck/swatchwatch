/** The polishes of a mani, as they are picked and sent (#269, #1088). */
import type { ManicurePolishRole } from "../types/manicure";

/** Each polish once per role: two accents of a look can end up the same, and the API takes a pair only once. */
export function oncePerRole<E extends { shadeId: string | number; role: ManicurePolishRole }>(entries: readonly E[]): E[] {
  const seen = new Set<string>();
  return entries.filter(({ shadeId, role }) => {
    const key = `${shadeId}:${role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
