/**
 * Every place in the app that leads to or names a feature an admin can switch off (#991), and the
 * features it needs. A new link to such a feature gets a row here, and `entry-points.test.ts` pins
 * what each switch hides. The screens themselves are gated by `FeatureGate`.
 */
import type { UserFeatureName, UserFeatures } from "swatchwatch-shared";

const NEEDS = {
  /** The Manis tab. */
  manisTab: ["maniLog"],
  /** Home: "Log today's mani" on the pick, and which pairings go into it. */
  homeLogMani: ["maniLog"],
  /** Home: the Untried count (the web's dashboard tile has the same rule). */
  homeUntried: ["stats", "maniLog"],
  homeInsights: ["stats"],
  homeLooks: ["looks"],
  homeGaps: ["gapMap"],
  searchPhotoMatch: ["photoMatch"],
  addPhotoMatch: ["photoMatch"],
  /** "Can't find it? Add it manually" on Search. Finishing a scan by hand is always possible. */
  searchManualAdd: ["manualAdd"],
  /** Collection: the Untried preset, filter and badges; the wear reasons of "Pick for me". */
  triedState: ["maniLog"],
  /** Polish screen: log buttons, "Mark tried", worn / tried line and wear history. */
  polishWear: ["maniLog"],
  polishNailPhoto: ["maniLog"],
  /** Polish screen: "Looks with this polish". */
  polishLooks: ["looks"],
  /** Looks: "Wear this" opens the mani log form. */
  looksWear: ["maniLog"],
  /** Insights: worn vs waiting, cost per wear, most worn. */
  insightsWear: ["maniLog"],
  /** Collection: the Place filter; the place on rows; "Lives in" on the polish screen (#1117). */
  storagePlaces: ["storagePlaces"],
  /** "Cost per wear" in the mani log's own text is a stat. */
  manisCostPerWear: ["stats"],
} as const satisfies Record<string, readonly UserFeatureName[]>;

export type EntryPoint = keyof typeof NEEDS;
export type EntryPoints = Record<EntryPoint, boolean>;

export const ENTRY_POINTS = Object.keys(NEEDS) as EntryPoint[];

export function visibleEntryPoints(features: UserFeatures): EntryPoints {
  return Object.fromEntries(
    ENTRY_POINTS.map((name) => [name, NEEDS[name].every((feature) => features[feature])]),
  ) as EntryPoints;
}

/** The Home panel's Insights button. */
export function insightsButtonTitle(features: Pick<UserFeatures, "maniLog">): string {
  return features.maniLog ? "Insights: spend, most worn, cost per wear" : "Insights: spend by brand and month";
}

/** Under the checklist of someone who owns nothing yet. */
export function homeNewUserText(features: Pick<UserFeatures, "stats">): string {
  return `Your counts${features.stats ? ", picks and insights" : " and picks"} show up here as soon as you add a polish.`;
}

export function insightsEmptyText(features: Pick<UserFeatures, "maniLog">): string {
  return features.maniLog
    ? "Spend by brand and month, what you wear most and cost per wear appear here once you add polishes you own."
    : "Spend by brand and month appears here once you add polishes you own.";
}

/**
 * `/polishes/new` is also where Rapid Add sends a bottle it could not match, with what it read;
 * that does not depend on the "Add by hand" feature (the web's `manualFormAlwaysOpen`).
 */
export function manualFormAlwaysOpen(params: Record<string, unknown>): boolean {
  return ["capture", "barcode", "brand", "name"].some((key) => Boolean(params[key]));
}
