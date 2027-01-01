/**
 * Runtime setting overrides: the settings an admin can change from `/admin?tab=settings` without
 * a deploy.
 *
 * Every setting here is a Function App setting (an environment variable) that the code reads
 * when it uses it, never once at startup. An override is a row of `app_settings` keyed
 * `runtime:<ENV_NAME>`. Each instance loads the overrides at most every `RUNTIME_SETTINGS_REFRESH_MS`
 * (before a request, a timer run or a queue message) and writes them over `process.env`, so every
 * existing reader (`isFeatureEnabled`, `parseIntEnv(process.env.X, …)`) sees the override with no
 * change of its own. Removing an override puts back the value the deploy set.
 *
 * Rules for adding a setting to `RUNTIME_SETTINGS`:
 * - It is read at call time. A value read at module load (a timer schedule, the pool size, the
 *   CORS lists) cannot change without a restart, so it stays out.
 * - It is the same for every Function App on this database. `BACKGROUND_FUNCTIONS_DISABLED`
 *   differs per app, so it stays out.
 * - It is not a secret, an endpoint, a deployment name or an auth setting.
 * - `min` / `max` match what the reading code accepts, so a saved value is never clamped silently.
 *
 * Failing safe: a load that fails keeps the overrides already applied and is reported.
 *
 * Loading is off until `enableRuntimeSettings()` is called, which only the app's entry point
 * (`src/index.ts`) does. A test that loads one handler with a mocked database therefore never sees
 * the overrides query among the statements it checks, whatever its environment holds.
 */
import type { PoolClient } from "pg";
import type { RuntimeSetting, RuntimeSettingGroup, RuntimeSettingType } from "swatchwatch-shared";
import { query, transaction } from "./db";
import { parseFlagValue } from "./feature-flags";
import { trackException } from "./telemetry";

export interface RuntimeSettingDefinition {
  /** The environment variable name. */
  key: string;
  label: string;
  description: string;
  group: RuntimeSettingGroup;
  type: RuntimeSettingType;
  min?: number;
  max?: number;
  /** For a number whose 0 means off: the smallest value that switches it on. Anything between is refused. */
  minWhenOn?: number;
  defaultValue: string;
  /** Used in place of a stored override that is not valid, which otherwise leaves the deployed value in force. */
  invalidOverrideValue?: string;
  /** The flag also reads `1`, `yes` and `on` as on in its deployed value. */
  lenient?: boolean;
  /** `/privacy` states this setting in words (docs/agents/environment-variables.md). */
  quotedByPrivacyPolicy?: boolean;
}

function flag(
  key: string,
  label: string,
  description: string,
  group: RuntimeSettingGroup,
  extra: Pick<RuntimeSettingDefinition, "lenient" | "quotedByPrivacyPolicy"> = {}
): RuntimeSettingDefinition {
  return { key, label, description, group, type: "flag", defaultValue: "false", ...extra };
}

function integer(
  key: string,
  label: string,
  description: string,
  group: RuntimeSettingGroup,
  range: { min: number; max: number; defaultValue: number } & Pick<RuntimeSettingDefinition, "minWhenOn" | "invalidOverrideValue">
): RuntimeSettingDefinition {
  return { key, label, description, group, type: "integer", ...range, defaultValue: String(range.defaultValue) };
}

export const RUNTIME_SETTINGS: readonly RuntimeSettingDefinition[] = [
  flag("SHAREABLE_WISHLIST_ENABLED", "Shareable wishlists", "People can make a link that shows their wishlist. Off: every wishlist link stops working.", "features", {
    quotedByPrivacyPolicy: true,
  }),
  flag("SHAREABLE_LOOKS_ENABLED", "Shareable looks", "People can make a link that shows one of their looks. Off: every look link stops working.", "features", {
    quotedByPrivacyPolicy: true,
  }),
  flag("BOTTLE_CAPTURE_ENABLED", "Guided bottle capture", "Rapid Add asks for more photos of a bottle and reads its label to find the polish.", "features", {
    quotedByPrivacyPolicy: true,
  }),
  flag("EMAIL_ENABLED", "Site email", "People are asked about tips and news, and queued emails are sent. Needs a Resend key. Off: nobody is asked and nothing is sent.", "features", {
    quotedByPrivacyPolicy: true,
  }),
  flag("CATALOG_REFRESH_ENABLED", "Nightly catalog refresh", "The nightly timer queues one job for each source that can run.", "features"),
  flag("INGESTION_STRANDED_SWEEP_ENABLED", "Stranded job sweep", "The hourly timer recovers ingestion jobs that stopped making progress. Keep it on wherever the nightly refresh is on.", "features"),
  // 1 would let one person's scan be shared, so it is refused. 1000 is far more people than could
  // agree today and stops a slip such as a pasted barcode. Terraform checks the same range.
  integer(
    "BARCODE_PROMOTION_MIN_USERS",
    "Learned barcodes: people needed before a code can be shared",
    "How many people must have taught the app the same code for the same polish before the Barcodes tab offers it. An admin still approves each code by hand, and nobody sees who scanned it. 0 is off; 2 or more switches it on. Check first that the privacy policy covers it.",
    "features",
    { min: 0, minWhenOn: 2, max: 1000, defaultValue: 0, invalidOverrideValue: "0" }
  ),
  flag("HEX_DETECTION_BATCH_ENABLED", "Batch color detection", "Ingestion sends pictures to the batch deployment (cheaper, slower) and the poller collects the answers.", "hex-detection", {
    lenient: true,
  }),
  flag("HEX_DETECTION_SNAP_ENABLED", "Snap detected colors", "A detected color moves to the nearest color measured in the picture when one is close enough.", "hex-detection"),

  integer("CAPTURE_FRAMES_PER_HOUR", "Capture frames per hour", "The most photos one person can send to Rapid Add in an hour. 0 turns the limit off.", "capture", {
    min: 0,
    max: 100_000,
    defaultValue: 300,
  }),

  integer("HEX_DETECTION_CONCURRENCY", "Detection calls at once", "How many color detection calls run at the same time. Raise it only together with the deployment's capacity.", "hex-detection", {
    min: 1,
    max: 32,
    defaultValue: 4,
  }),
  integer("HEX_DETECTION_DELAY_MS", "Pause after each detection (ms)", "How long each slot waits after a call. 0 means no pause.", "hex-detection", {
    min: 0,
    max: 60_000,
    defaultValue: 1000,
  }),
  integer("HEX_DETECTION_BATCH_MIN_IMAGES", "Smallest batch (pictures)", "A job with fewer pictures than this is detected one call at a time instead of in a batch.", "hex-detection", {
    min: 1,
    max: 1000,
    defaultValue: 5,
  }),
  integer("HEX_DETECTION_BATCH_MAX_IN_FLIGHT", "Batches waiting per job", "A job pauses once it has this many batches waiting for answers.", "hex-detection", {
    min: 1,
    max: 100,
    defaultValue: 20,
  }),
  integer("INGESTION_AI_BATCH_MAX_POLL_JOBS", "Jobs checked per poll", "How many waiting jobs the batch poller checks each minute.", "hex-detection", {
    min: 1,
    max: 100,
    defaultValue: 10,
  }),

  integer("CATALOG_REFRESH_STAGGER_SECONDS", "Refresh stagger (seconds)", "The nightly refresh starts each source this long after the one before.", "ingestion", {
    min: 0,
    max: 3600,
    defaultValue: 120,
  }),
  integer("CATALOG_REFRESH_MAX_SOURCES_PER_RUN", "Sources per nightly refresh", "The most sources one nightly refresh queues; the rest wait for the next night. 0 means all of them.", "ingestion", {
    min: 0,
    max: 1000,
    defaultValue: 0,
  }),
  integer("INGESTION_STRANDED_AFTER_MINUTES", "Stranded after (minutes)", "How long a running job may show no progress before the sweep recovers it.", "ingestion", {
    min: 60,
    max: 10_080,
    defaultValue: 360,
  }),
  integer("SHOPIFY_CONNECTOR_MAX_PAGES", "Store pages per run", "The most pages of 250 products read from one store in a run. A source's own page limit still wins.", "ingestion", {
    min: 1,
    max: 200,
    defaultValue: 30,
  }),
  integer("SHOPIFY_CONNECTOR_PAGE_DELAY_MS", "Pause between store pages (ms)", "How long to wait between two requests to the same store.", "ingestion", {
    min: 0,
    max: 10_000,
    defaultValue: 1000,
  }),
  integer("SITEMAP_JSONLD_MAX_PAGES_PER_RUN", "Sitemap pages per run", "The most product pages a sitemap crawl fetches before it hands off.", "ingestion", {
    min: 10,
    max: 300,
    defaultValue: 150,
  }),
  integer("SOURCE_IMAGE_MAX_PER_PRODUCT", "Pictures stored per product", "The most pictures ingestion downloads and stores for one product in a run.", "ingestion", {
    min: 1,
    max: 50,
    defaultValue: 8,
  }),
  integer("GALLERY_MAX_IMAGES_PER_SHADE", "Gallery pictures per shade", "The most gallery pictures one product links to its shade. 0 means no limit.", "ingestion", {
    min: 0,
    max: 200,
    defaultValue: 0,
  }),
];

/** Prefix of the `app_settings` keys that hold overrides. */
export const RUNTIME_SETTING_KEY_PREFIX = "runtime:";
/** How long an instance uses the overrides it loaded before it asks the database again. */
export const RUNTIME_SETTINGS_REFRESH_MS = 30_000;
/** After a failed load, the next try comes this soon. */
const RETRY_AFTER_FAILURE_MS = 5_000;
/** A request waits at most this long for a load; a slow one finishes in the background. */
const MAX_WAIT_MS = 2_000;

const definitionsByKey = new Map(RUNTIME_SETTINGS.map((definition) => [definition.key, definition]));

/** What the deploy set, read before any override is written over `process.env`. */
const deployedValues = new Map<string, string | undefined>(RUNTIME_SETTINGS.map((definition) => [definition.key, process.env[definition.key]]));

export function findRuntimeSetting(key: string): RuntimeSettingDefinition | undefined {
  return definitionsByKey.get(key);
}

/**
 * The stored form of a value an admin sent, or an `error` sentence. A flag is `true` or `false`;
 * an integer is a whole number inside the setting's range.
 */
export function normalizeRuntimeSettingValue(definition: RuntimeSettingDefinition, raw: unknown): { value: string } | { error: string } {
  if (definition.type === "flag") {
    if (raw === true || raw === "true") return { value: "true" };
    if (raw === false || raw === "false") return { value: "false" };
    return { error: `${definition.key} must be true or false` };
  }
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const min = definition.min ?? 0;
  const max = definition.max ?? Number.MAX_SAFE_INTEGER;
  const { minWhenOn } = definition;
  const range = minWhenOn === undefined ? `a whole number from ${min} to ${max}` : `0 (off) or a whole number from ${minWhenOn} to ${max}`;
  const value = Number(text);
  if (!/^\d{1,15}$/.test(text) || value < min || value > max || (minWhenOn !== undefined && value !== 0 && value < minWhenOn)) {
    return { error: `${definition.key} must be ${range}` };
  }
  return { value: String(value) };
}

/** A value in its stored form, or null when it is not valid for its setting. */
function validValue(definition: RuntimeSettingDefinition, raw: unknown): string | null {
  const normalized = normalizeRuntimeSettingValue(definition, raw);
  return "value" in normalized ? normalized.value : null;
}

/** What a stored override does: a valid one its value, any other `invalidOverrideValue`, or nothing. */
function usableOverride(definition: RuntimeSettingDefinition, stored: unknown): string | null {
  return validValue(definition, stored) ?? definition.invalidOverrideValue ?? null;
}

/**
 * The number a setting has now, read at call time: the override (written over `env` by
 * `applyRuntimeOverrides`), else the deployed value, else, when that is unset or not valid, the default.
 */
export function runtimeIntegerSetting(key: string, env: NodeJS.ProcessEnv = process.env): number {
  const definition = integerDefinition(key);
  return Number(validValue(definition, env[key]) ?? definition.defaultValue);
}

function integerDefinition(key: string): RuntimeSettingDefinition {
  const definition = findRuntimeSetting(key);
  if (definition?.type !== "integer") throw new Error(`${key} is not a whole-number runtime setting`);
  return definition;
}

/**
 * The same number read from the database, for an action that must not run on a value this instance
 * has not loaded yet (`refreshRuntimeSettings` may fail or time out). Throws when the read fails.
 */
export async function readRuntimeIntegerSetting(client: Pick<PoolClient, "query">, key: string): Promise<number> {
  const definition = integerDefinition(key);
  const { rows } = await client.query<{ setting_value: unknown }>(`SELECT setting_value FROM app_settings WHERE setting_key = $1`, [
    RUNTIME_SETTING_KEY_PREFIX + key,
  ]);
  const override = rows.length > 0 ? usableOverride(definition, rows[0].setting_value) : null;
  return Number(effectiveValue(definition, override, deployedValues.get(key) ?? null));
}

/**
 * Writes the overrides over `env`: a valid override replaces the setting, and a setting without
 * one goes back to the value the deploy set. Settings outside `RUNTIME_SETTINGS` are never touched.
 */
export function applyRuntimeOverrides(overrides: ReadonlyMap<string, unknown>, env: NodeJS.ProcessEnv = process.env): void {
  for (const definition of RUNTIME_SETTINGS) {
    const override = overrides.has(definition.key) ? usableOverride(definition, overrides.get(definition.key)) : null;
    const next = override ?? deployedValues.get(definition.key);
    if (next === undefined) delete env[definition.key];
    else env[definition.key] = next;
  }
}

let enabled = false;
let nextRefreshAt = 0;
let loading: Promise<void> | null = null;

/** Turns loading on. Called once by `src/index.ts`, so only the running app reads overrides. */
export function enableRuntimeSettings(): void {
  enabled = true;
}

async function loadOverrides(): Promise<void> {
  try {
    const result = await query<{ setting_key: string; setting_value: unknown }>(
      `SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE $1`,
      [`${RUNTIME_SETTING_KEY_PREFIX}%`]
    );
    const overrides = new Map<string, unknown>();
    for (const row of result.rows) {
      if (typeof row.setting_key !== "string" || !row.setting_key.startsWith(RUNTIME_SETTING_KEY_PREFIX)) continue;
      overrides.set(row.setting_key.slice(RUNTIME_SETTING_KEY_PREFIX.length), row.setting_value);
    }
    applyRuntimeOverrides(overrides);
    nextRefreshAt = Date.now() + RUNTIME_SETTINGS_REFRESH_MS;
  } catch (error) {
    // The overrides already applied stay in force; the deploy's values would be the wrong fallback
    // for a setting an admin turned off on purpose.
    nextRefreshAt = Date.now() + RETRY_AFTER_FAILURE_MS;
    console.warn("[runtime-settings] could not load the overrides; keeping the ones already applied", error);
    trackException(error, { area: "runtime-settings.refresh" });
  }
}

function startLoad(): Promise<void> {
  loading ??= loadOverrides().finally(() => {
    loading = null;
  });
  return loading;
}

/**
 * Makes sure this instance's overrides are at most `RUNTIME_SETTINGS_REFRESH_MS` old. Called
 * before every request (`withCors`), timer run and queue message (`background-functions.ts`).
 * Never throws. `force` reloads now and waits for it (after an admin saved a change). Does nothing
 * until `enableRuntimeSettings()` has been called.
 */
export async function refreshRuntimeSettings(options: { force?: boolean } = {}): Promise<void> {
  if (!enabled) return;
  if (options.force) {
    // A load that began before the change may not have seen it: let it end, then load again.
    if (loading) await loading;
    await startLoad();
    return;
  }
  if (Date.now() < nextRefreshAt) return;
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, MAX_WAIT_MS);
  });
  await Promise.race([startLoad(), waited]);
  clearTimeout(timer);
}

/** Test hook: forget when the overrides were last loaded, and turn loading on or off. */
export function resetRuntimeSettingsRefreshForTests(options: { enabled: boolean }): void {
  enabled = options.enabled;
  nextRefreshAt = 0;
  loading = null;
}

interface StoredOverrideRow {
  setting_key: string;
  setting_value: unknown;
  updatedAt: string | null;
  updatedBy: string | null;
}

function effectiveValue(definition: RuntimeSettingDefinition, override: string | null, deployed: string | null): string {
  if (override !== null) return override;
  if (definition.type === "flag") return String(parseFlagValue(deployed ?? undefined, definition.lenient));
  return validValue(definition, deployed) ?? definition.defaultValue;
}

/** Every setting with its deployed value, its override and what the app uses now. */
export async function listRuntimeSettings(): Promise<RuntimeSetting[]> {
  const result = await query<StoredOverrideRow>(
    `SELECT s.setting_key,
            s.setting_value,
            to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
            COALESCE(u.email, u.handle) AS "updatedBy"
     FROM app_settings s
     LEFT JOIN app_user u ON u.user_id = s.updated_by
     WHERE s.setting_key LIKE $1`,
    [`${RUNTIME_SETTING_KEY_PREFIX}%`]
  );
  const stored = new Map(result.rows.map((row) => [row.setting_key.slice(RUNTIME_SETTING_KEY_PREFIX.length), row]));
  return RUNTIME_SETTINGS.map((definition): RuntimeSetting => {
    const row = stored.get(definition.key);
    const override = row ? usableOverride(definition, row.setting_value) : null;
    const deployed = deployedValues.get(definition.key)?.trim() || null;
    return {
      key: definition.key,
      label: definition.label,
      description: definition.description,
      group: definition.group,
      type: definition.type,
      ...(definition.type === "integer" ? { min: definition.min, max: definition.max } : {}),
      ...(definition.minWhenOn === undefined ? {} : { minWhenOn: definition.minWhenOn }),
      defaultValue: definition.defaultValue,
      deployedValue: deployed,
      overrideValue: override,
      effectiveValue: effectiveValue(definition, override, deployed),
      quotedByPrivacyPolicy: definition.quotedByPrivacyPolicy === true,
      updatedAt: override === null ? null : (row?.updatedAt ?? null),
      updatedBy: override === null ? null : (row?.updatedBy ?? null),
    };
  });
}

type AuditClient = Pick<PoolClient, "query">;

async function recordSettingChange(
  client: AuditClient,
  adminUserId: number,
  action: "setting.override" | "setting.reset",
  key: string,
  from: string | null,
  to: string | null
): Promise<void> {
  await client.query(
    `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
     VALUES ($1, NULL, $2, $3::jsonb, NULL)`,
    [adminUserId, action, JSON.stringify({ setting: key, value: { from, to } })]
  );
}

/** What the stored override does now, so a damaged one is recorded as the value it gave. */
async function readStoredOverride(client: AuditClient, definition: RuntimeSettingDefinition): Promise<string | null> {
  const existing = await client.query<{ setting_value: unknown }>(`SELECT setting_value FROM app_settings WHERE setting_key = $1 FOR UPDATE`, [
    RUNTIME_SETTING_KEY_PREFIX + definition.key,
  ]);
  return existing.rows.length > 0 ? usableOverride(definition, existing.rows[0].setting_value) : null;
}

/** Saves an override (already normalized) and records who changed it. Returns the value it replaced. */
export async function saveRuntimeSettingOverride(definition: RuntimeSettingDefinition, value: string, adminUserId: number): Promise<{ previous: string | null }> {
  return transaction(async (client) => {
    const previous = await readStoredOverride(client, definition);
    await client.query(
      `INSERT INTO app_settings (setting_key, setting_value, description, updated_at, updated_by)
       VALUES ($1, to_jsonb($2::text), $3, now(), $4)
       ON CONFLICT (setting_key)
       DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [RUNTIME_SETTING_KEY_PREFIX + definition.key, value, `Runtime override of ${definition.key}`, adminUserId]
    );
    if (previous !== value) await recordSettingChange(client, adminUserId, "setting.override", definition.key, previous, value);
    return { previous };
  });
}

/** Removes an override, so the deployed value applies again. Returns whether there was one. */
export async function removeRuntimeSettingOverride(definition: RuntimeSettingDefinition, adminUserId: number): Promise<{ removed: boolean }> {
  return transaction(async (client) => {
    const previous = await readStoredOverride(client, definition);
    const deleted = await client.query(`DELETE FROM app_settings WHERE setting_key = $1`, [RUNTIME_SETTING_KEY_PREFIX + definition.key]);
    const removed = (deleted.rowCount ?? 0) > 0;
    if (removed) await recordSettingChange(client, adminUserId, "setting.reset", definition.key, previous, null);
    return { removed };
  });
}
