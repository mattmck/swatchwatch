import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { RuntimeSettingsResponse } from "swatchwatch-shared";
import { withAdmin } from "../lib/auth";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import {
  findRuntimeSetting,
  listRuntimeSettings,
  normalizeRuntimeSettingValue,
  refreshRuntimeSettings,
  removeRuntimeSettingOverride,
  RUNTIME_SETTINGS_REFRESH_MS,
  saveRuntimeSettingOverride,
} from "../lib/runtime-settings";
import { trackEvent } from "../lib/telemetry";

/**
 * Runtime settings an admin can change without a deploy (`/admin?tab=settings`,
 * lib/runtime-settings.ts). Admin-only; the settings are app-wide, not per user.
 *
 * - `GET /api/settings-admin` — every setting with its deployed value, override and effective value.
 * - `PUT /api/settings-admin/{key}` — body `{ value }`: save an override.
 * - `DELETE /api/settings-admin/{key}` — remove the override, so the deployed value applies again.
 *
 * `{key}` is the environment variable name and must be one of `RUNTIME_SETTINGS`: no other
 * setting can be read or written here. Both writes answer with the full list.
 */
async function settingsResponse(): Promise<HttpResponseInit> {
  const body: RuntimeSettingsResponse = {
    settings: await listRuntimeSettings(),
    refreshSeconds: RUNTIME_SETTINGS_REFRESH_MS / 1000,
  };
  return { status: 200, jsonBody: body };
}

export async function listSettings(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/settings-admin");
  try {
    return await settingsResponse();
  } catch (error) {
    return internalServerError(context, error, "Failed to list settings", "settings-admin.list");
  }
}

export async function writeSetting(request: HttpRequest, context: InvocationContext, adminUserId: number): Promise<HttpResponseInit> {
  const definition = findRuntimeSetting(request.params.key ?? "");
  if (!definition) return { status: 404, jsonBody: { error: "Setting not found" } };
  const method = request.method?.toUpperCase();
  context.log(`${method} /api/settings-admin/${definition.key}`);

  try {
    if (method === "DELETE") {
      const { removed } = await removeRuntimeSettingOverride(definition, adminUserId);
      if (removed) trackEvent("admin.setting_reset", { setting: definition.key, actorUserId: adminUserId });
    } else {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
      }
      if (!body || typeof body !== "object" || Array.isArray(body) || !("value" in body)) {
        return { status: 400, jsonBody: { error: "value is required" } };
      }
      const normalized = normalizeRuntimeSettingValue(definition, (body as { value: unknown }).value);
      if ("error" in normalized) return { status: 400, jsonBody: { error: normalized.error } };
      const { previous } = await saveRuntimeSettingOverride(definition, normalized.value, adminUserId);
      if (previous !== normalized.value) {
        trackEvent("admin.setting_override", { setting: definition.key, value: normalized.value, actorUserId: adminUserId });
      }
    }
    // This instance uses the change at once; the others pick it up within the refresh time.
    await refreshRuntimeSettings({ force: true });
    return await settingsResponse();
  } catch (error) {
    return internalServerError(context, error, "Failed to save setting", "settings-admin.write");
  }
}

app.http("settings-admin-list", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "settings-admin",
  handler: withCors(withAdmin(listSettings)),
});

app.http("settings-admin-item", {
  methods: ["PUT", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "settings-admin/{key}",
  handler: withCors(withAdmin(writeSetting)),
});
