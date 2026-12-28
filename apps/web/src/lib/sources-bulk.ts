import { isPermissionOk, type AdminSourceListItem } from "swatchwatch-shared";

/** What the admin Sources tab can do to several ticked sources at once. */
export type SourceBulkAction = "run" | "turn-on" | "turn-off" | "images-on" | "images-off";

export const SOURCE_BULK_ACTIONS: readonly SourceBulkAction[] = ["run", "turn-on", "turn-off", "images-on", "images-off"];

export const SOURCE_BULK_LABELS: Record<SourceBulkAction, string> = {
  run: "Run ingestion",
  "turn-on": "Turn on",
  "turn-off": "Turn off",
  "images-on": "Allow images",
  "images-off": "Don't allow images",
};

export interface SourceBulkPlan {
  /** The ticked sources the action is carried out on. */
  apply: AdminSourceListItem[];
  /** The ticked sources it leaves alone, each with the reason shown to the admin. */
  skipped: Array<{ source: AdminSourceListItem; reason: string }>;
}

const jobActive = (source: AdminSourceListItem) => source.lastJob?.status === "queued" || source.lastJob?.status === "running";

/**
 * Why `action` leaves `source` alone, or null when it applies. The rules are the side panel's:
 * only a source that is on runs, images are a setting of a recorded OK, and a source without an
 * OK on record is never turned on in bulk (the panel asks about each one).
 */
export function sourceBulkSkipReason(action: SourceBulkAction, source: AdminSourceListItem): string | null {
  switch (action) {
    case "run":
      if (!source.fetchable) return "cannot be fetched";
      if (!source.enabled) return "is off";
      if (jobActive(source)) return `has a job ${source.lastJob?.status}`;
      return null;
    case "turn-on":
      if (!source.fetchable) return "cannot be fetched";
      if (source.enabled) return "is already on";
      if (source.needsStoreOk && !isPermissionOk(source.permission.status)) return "has no OK on record";
      return null;
    case "turn-off":
      return source.enabled ? null : "is already off";
    case "images-on":
    case "images-off":
      if (source.permission.status !== "granted") return "has no recorded OK to set images on";
      if (source.imagesPermitted === (action === "images-on")) return action === "images-on" ? "already allows images" : "already allows no images";
      return null;
  }
}

/** Splits the ticked sources into those `action` applies to and those it skips, in list order. */
export function planSourceBulk(action: SourceBulkAction, sources: readonly AdminSourceListItem[]): SourceBulkPlan {
  const plan: SourceBulkPlan = { apply: [], skipped: [] };
  for (const source of sources) {
    const reason = sourceBulkSkipReason(action, source);
    if (reason === null) plan.apply.push(source);
    else plan.skipped.push({ source, reason });
  }
  return plan;
}

/** The ticked ids after the header box of a section is clicked: all of its rows on, or all off. */
export function toggleSection(selected: ReadonlySet<number>, sectionIds: readonly number[]): Set<number> {
  const next = new Set(selected);
  const allOn = sectionIds.length > 0 && sectionIds.every((id) => next.has(id));
  for (const id of sectionIds) {
    if (allOn) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** "3 queued", "3 queued, 1 failed": the toast after a bulk action. */
export function bulkResultText(done: string, succeeded: number, failed: number): string {
  return failed > 0 ? `${succeeded} ${done}, ${failed} failed` : `${succeeded} ${done}`;
}
