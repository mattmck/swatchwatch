/**
 * Runtime settings an admin can change from `/admin?tab=settings` without a deploy
 * (`GET/PUT/DELETE /api/settings-admin`). Each one is a Function App setting (an environment
 * variable) that the code reads when it is used; an override stored in the database replaces the
 * deployed value on every running instance within about half a minute.
 */
export type RuntimeSettingType = "flag" | "integer";

export const RUNTIME_SETTING_GROUPS = ["features", "capture", "hex-detection", "ingestion"] as const;
export type RuntimeSettingGroup = (typeof RUNTIME_SETTING_GROUPS)[number];

export interface RuntimeSetting {
  /** The environment variable name, e.g. `CAPTURE_FRAMES_PER_HOUR`. */
  key: string;
  label: string;
  description: string;
  group: RuntimeSettingGroup;
  type: RuntimeSettingType;
  /** Integers only: the smallest and largest value accepted. */
  min?: number;
  max?: number;
  /** Integers whose 0 means off: the smallest value that switches them on. Anything between is refused. */
  minWhenOn?: number;
  /** What the code uses when neither a deployed value nor an override is set. */
  defaultValue: string;
  /** The value the deploy set on this instance (GitHub variable through Terraform), or null when unset. */
  deployedValue: string | null;
  /** The override stored in the database, or null when there is none. */
  overrideValue: string | null;
  /** What the app uses now: the override, else the deployed value, else the default. */
  effectiveValue: string;
  /** The privacy policy states this setting's value in words, so a change needs a policy change too. */
  quotedByPrivacyPolicy: boolean;
  /** When the override was last saved, and by whom (email or handle), when there is one. */
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RuntimeSettingsResponse {
  settings: RuntimeSetting[];
  /** Longest time, in seconds, before another running instance picks a change up. */
  refreshSeconds: number;
}

/** Body of `PUT /api/settings-admin/{key}`: `"true"` / `"false"` for a flag, a whole number for an integer. */
export interface RuntimeSettingUpdateRequest {
  value: string;
}
