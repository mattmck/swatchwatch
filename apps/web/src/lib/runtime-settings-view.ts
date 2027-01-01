import { RUNTIME_SETTING_GROUPS, type RuntimeSetting, type RuntimeSettingGroup } from "swatchwatch-shared";

/** Pure helpers for the admin Settings tab (`settings-tab.tsx`). */

export const RUNTIME_SETTING_GROUP_INFO: Record<RuntimeSettingGroup, { title: string; description: string }> = {
  features: { title: "Server switches", description: "Switches for whole features and timers." },
  capture: { title: "Rapid Add", description: "Limits on what one person can send." },
  "hex-detection": { title: "Color detection", description: "How ingestion asks the model for a polish's color." },
  ingestion: { title: "Ingestion", description: "How much each job reads and stores, and how the nightly refresh is paced." },
};

/** The settings in the order the tab shows them: by group, then as the API listed them. */
export function groupRuntimeSettings(settings: readonly RuntimeSetting[]): Array<{ group: RuntimeSettingGroup; settings: RuntimeSetting[] }> {
  return RUNTIME_SETTING_GROUPS.map((group) => ({ group, settings: settings.filter((setting) => setting.group === group) })).filter(
    (entry) => entry.settings.length > 0
  );
}

/** A value in words: on / off for a flag, the number for an integer. */
export function formatSettingValue(setting: Pick<RuntimeSetting, "type">, value: string): string {
  if (setting.type === "flag") return value === "true" ? "on" : "off";
  return Number(value).toLocaleString("en-US");
}

/** Where the value in use comes from, as one sentence for under the control. */
export function describeSettingSource(setting: RuntimeSetting): string {
  const deployed = setting.deployedValue === null ? `not set, so the default (${formatSettingValue(setting, setting.defaultValue)}) applies` : `"${setting.deployedValue}"`;
  if (setting.overrideValue === null) return `Deployed value: ${deployed}.`;
  const who = setting.updatedBy ? ` by ${setting.updatedBy}` : "";
  const when = setting.updatedAt ? ` on ${setting.updatedAt.slice(0, 10)}` : "";
  return `Changed here${who}${when}. Deployed value: ${deployed}.`;
}

/** The whole number the admin typed, as the API wants it, or a sentence saying why it cannot be saved. */
export function parseIntegerInput(setting: Pick<RuntimeSetting, "min" | "max" | "minWhenOn">, raw: string): { value: string } | { error: string } {
  const text = raw.trim();
  const min = setting.min ?? 0;
  const max = setting.max ?? Number.MAX_SAFE_INTEGER;
  const { minWhenOn } = setting;
  const range =
    minWhenOn === undefined
      ? `Enter a whole number from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`
      : `Enter 0 (off) or a whole number from ${minWhenOn.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`;
  if (!/^\d{1,15}$/.test(text)) return { error: range };
  const value = Number(text);
  if (value < min || value > max || (minWhenOn !== undefined && value !== 0 && value < minWhenOn)) return { error: range };
  return { value: String(value) };
}
