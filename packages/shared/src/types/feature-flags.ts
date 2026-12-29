/** Feature flags the API reports to clients (`GET /api/config/flags`); internal flags are never listed. */
export const FEATURE_FLAG_NAMES = ["shareableWishlist", "shareableLooks", "bottleCapture"] as const;

export type PublicFeatureFlagName = (typeof FEATURE_FLAG_NAMES)[number];

/**
 * User-facing features an admin turns on and off without a deploy (#969): one row each in the
 * `feature_flag` table, edited in `/admin?tab=features`. Adding one needs an entry here and in
 * `USER_FEATURES`, a migration that inserts its row, and its override in the Functions registry
 * (`lib/feature-flags.ts`).
 */
export const USER_FEATURE_NAMES = ["looks", "trendingLooks", "photoMatch", "gapMap", "maniLog", "stats", "manualAdd", "inventoryMode", "multiColor", "storagePlaces"] as const;

export type UserFeatureName = (typeof USER_FEATURE_NAMES)[number];

/** What an admin reads next to each switch. */
export const USER_FEATURES: Record<UserFeatureName, { label: string; description: string }> = {
  looks: { label: "Looks", description: "Complete looks built from the polishes someone owns." },
  trendingLooks: {
    label: "Trending now",
    description: "The tab in Looks with sets for the season, holidays and new arrivals. Needs Looks.",
  },
  photoMatch: { label: "Photo Match", description: "Finds polishes that match a color in a photo." },
  gapMap: { label: "Gap Map", description: "Shows which colors a collection has few or none of." },
  maniLog: {
    label: "Mani Log",
    description: "Logging manis, wear history, and which polishes have been tried.",
  },
  stats: { label: "Stats", description: "Spending and wear panels on the dashboard." },
  manualAdd: {
    label: "Add by hand",
    description: "The form for typing in a new polish. Editing a polish and finishing a scan by hand always work.",
  },
  inventoryMode: {
    label: "Inventory mode",
    description:
      "A switch in Rapid Add that adds bottles we are sure about without a tap. Turn it on only after a bottle replay with 0 wrong matches.",
  },
  multiColor: {
    label: "Two colors for thermals",
    description:
      "Marks thermal polishes and shows both colors, cold and warm, of those labeled in Hex Labeling. Labeling works while this is off.",
  },
  storagePlaces: {
    label: "Storage places",
    description: "Which bin, box or drawer a polish lives in: on its page, in the lists and in Rapid Add.",
  },
};

/** Who sees a feature while it is on. */
export const FEATURE_AUDIENCES = ["everyone", "admins", "users"] as const;

export type FeatureAudience = (typeof FEATURE_AUDIENCES)[number];

/** The most people one feature can be limited to. */
export const FEATURE_MAX_USERS = 200;

export type UserFeatures = Record<UserFeatureName, boolean>;

export function isUserFeatureName(value: unknown): value is UserFeatureName {
  return (USER_FEATURE_NAMES as readonly unknown[]).includes(value);
}

/** Every feature with one answer. */
export function allUserFeatures(on: boolean): UserFeatures {
  return Object.fromEntries(USER_FEATURE_NAMES.map((name) => [name, on])) as UserFeatures;
}

/** Known features only, on only for exactly `true`; null when `raw` is not an object. */
export function parseUserFeatures(raw: unknown): UserFeatures | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  return Object.fromEntries(USER_FEATURE_NAMES.map((name) => [name, record[name] === true])) as UserFeatures;
}

export interface FeatureFlagsResponse {
  flags: Record<PublicFeatureFlagName, boolean>;
  /** The user-facing features, answered for the caller (signed out: only what everyone sees). */
  features: UserFeatures;
  /**
   * Present when the stored settings or the caller could not be read: the features that depend on
   * them are reported off, but that is not a real answer. Clients keep the last one they had.
   */
  featuresUnavailable?: true;
  /**
   * Local test harness only: the Functions host's AI record/replay mode (`AI_REPLAY_MODE`), present
   * only when it is `record` or `replay`. Never present on a hosted Azure instance (forced off there),
   * so clients must not depend on it; the capture replay e2e test and `eval:bottle` read it.
   */
  aiReplayMode?: "record" | "replay";
}

/** One feature as the admin page shows it. */
export interface AdminFeatureFlag {
  name: UserFeatureName;
  enabled: boolean;
  audience: FeatureAudience;
  /** The people of the `users` audience; kept while another audience is chosen. */
  users: { userId: number; label: string }[];
  /** An app setting forces the feature on for everyone, whatever is stored. */
  forcedOn: boolean;
  /** Null while the row is as the migration left it. */
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Response of `GET /api/feature-flags-admin`. */
export interface AdminFeatureFlagListResponse {
  features: AdminFeatureFlag[];
}

/** Body of `PUT /api/feature-flags-admin/{name}`: what is left out stays as it is. */
export interface AdminFeatureFlagUpdateRequest {
  enabled?: boolean;
  audience?: FeatureAudience;
  userIds?: number[];
}
