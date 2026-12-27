import type { AdminFeatureFlag } from "swatchwatch-shared";

/** One line on who sees a feature right now, for the admin Features tab (#969). */
export function featureStatusText(feature: AdminFeatureFlag): string {
  if (feature.forcedOn) return "On for everyone: a server setting overrides this switch.";
  if (!feature.enabled) return "Off for everyone.";
  if (feature.audience === "everyone") return "On for everyone.";
  if (feature.audience === "admins") return "On for admins only.";
  const count = feature.users.length;
  if (count === 0) return "Nobody is on the list yet, so nobody sees it.";
  return `On for ${count} ${count === 1 ? "person" : "people"}.`;
}
