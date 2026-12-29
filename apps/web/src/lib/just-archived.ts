import type { PolishStatus } from "swatchwatch-shared";

/**
 * Where a polish was that the edit form just archived. The form asks the polish's page for the archive message with
 * `archived=1` in the address. That can be typed or kept too, so it says no more than that; the page learns here
 * which reason the API recorded, and shows none as chosen when it does not know.
 */
const archivedFrom = new Map<string, PolishStatus>();

export function noteArchivedFrom(id: string, from: PolishStatus): void {
  archivedFrom.set(id, from);
}

/** Once: null for an archive that this visit's edit form did not make. */
export function takeArchivedFrom(id: string): PolishStatus | null {
  const from = archivedFrom.get(id) ?? null;
  archivedFrom.delete(id);
  return from;
}
