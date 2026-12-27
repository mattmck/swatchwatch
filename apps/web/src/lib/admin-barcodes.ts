import type { BarcodeCoverageBrand, BarcodeShadeRef, SharedBarcode } from "swatchwatch-shared";

/** "1 person", "3 people" */
export function peopleText(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

export function polishText(shade: Pick<BarcodeShadeRef, "brand" | "name">): string {
  return `${shade.brand} ${shade.name}`;
}

/**
 * The code as a US bottle prints it: 12 digits, where we store 13 with a leading zero. Null when what
 * we store is what is printed.
 */
export function printedCode(gtin: string): string | null {
  return gtin.length === 13 && gtin.startsWith("0") ? gtin.slice(1) : null;
}

/** "Dec 27, 2026" in the admin's own time zone. */
export function formatDecisionDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" });
}

/** Where a shared code's answer comes from, in one sentence. */
export function sharedSourceText(shared: SharedBarcode): string {
  if (shared.decidedAt) {
    const by = `${shared.decidedBy ? ` by ${shared.decidedBy}` : ""} on ${formatDecisionDay(shared.decidedAt)}`;
    if (shared.retired) return `Retired${by}.`;
    return shared.source === "learned" ? `Shared${by}, after people had learned it.` : `Corrected${by}.`;
  }
  const from = shared.sourceName ?? (shared.source === "admin" ? "an admin" : "a store");
  return `From ${from}, added on ${formatDecisionDay(shared.createdAt)}.`;
}

/** Share of a brand's polishes a scan can find, 0 to 100. Never 100 while one is missing, nor 0 while one is there. */
export function coveragePercent({ shadesWithCode, shadesWithoutCode }: Pick<BarcodeCoverageBrand, "shadesWithCode" | "shadesWithoutCode">): number {
  const total = shadesWithCode + shadesWithoutCode;
  if (total === 0 || shadesWithCode === 0) return 0;
  if (shadesWithoutCode === 0) return 100;
  return Math.min(99, Math.max(1, Math.round((shadesWithCode / total) * 100)));
}
