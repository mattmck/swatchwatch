"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { RuntimeSetting, RuntimeSettingsResponse } from "swatchwatch-shared";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { listRuntimeSettings, resetRuntimeSetting, saveRuntimeSetting } from "@/lib/api";
import {
  RUNTIME_SETTING_GROUP_INFO,
  describeSettingSource,
  formatSettingValue,
  groupRuntimeSettings,
  parseIntegerInput,
} from "@/lib/runtime-settings-view";

/**
 * Admin Settings tab: the Function App settings that can change without a deploy
 * (`/api/settings-admin`, `packages/functions/src/lib/runtime-settings.ts`). A change here is an
 * override stored in the database; removing it puts the deployed value back.
 */
export function SettingsTab() {
  const [data, setData] = useState<RuntimeSettingsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The setting being saved, so its controls are off until the answer is back.
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = useCallback(() => {
    listRuntimeSettings()
      .then(setData)
      .catch((error) => setLoadError(error instanceof Error ? error.message : "Could not load the settings."));
  }, []);
  useEffect(load, [load]);
  const retry = () => {
    setLoadError(null);
    load();
  };

  const change = useCallback(async (setting: RuntimeSetting, request: () => Promise<RuntimeSettingsResponse>, done: string) => {
    setSavingKey(setting.key);
    try {
      setData(await request());
      toast.success(done);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not save ${setting.label}.`);
    } finally {
      setSavingKey(null);
    }
  }, []);

  if (loadError && !data) return <ErrorState message={loadError} onRetry={retry} />;
  if (!data) return <BrandSpinner label="Loading settings…" />;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">
        A change here replaces the deployed value on every running instance within about {data.refreshSeconds} seconds, and stays until you
        remove it. Settings that are not listed (secrets, schedules, connection and sign-in settings, and the web and mobile build settings) still
        change through the GitHub environment variables and a deploy.
      </p>
      {groupRuntimeSettings(data.settings).map(({ group, settings }) => (
        <Card key={group}>
          <CardHeader>
            <CardTitle>{RUNTIME_SETTING_GROUP_INFO[group].title}</CardTitle>
            <CardDescription>{RUNTIME_SETTING_GROUP_INFO[group].description}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {settings.map((setting) => (
                <SettingRow
                  // A saved or removed override starts the row again, so a number field shows the value in use.
                  key={`${setting.key}:${setting.effectiveValue}:${setting.overrideValue ?? ""}`}
                  setting={setting}
                  saving={savingKey === setting.key}
                  disabled={savingKey !== null}
                  onSave={(value) =>
                    change(setting, () => saveRuntimeSetting(setting.key, value), `${setting.label} is now ${formatSettingValue(setting, value)}`)
                  }
                  onReset={() => change(setting, () => resetRuntimeSetting(setting.key), `${setting.label} is back to its deployed value`)}
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function SettingRow({
  setting,
  saving,
  disabled,
  onSave,
  onReset,
}: {
  setting: RuntimeSetting;
  saving: boolean;
  disabled: boolean;
  onSave: (value: string) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState(setting.effectiveValue);
  const [inputError, setInputError] = useState<string | null>(null);
  const controlId = `setting-${setting.key}`;
  const overridden = setting.overrideValue !== null;

  const saveNumber = () => {
    const parsed = parseIntegerInput(setting, draft);
    if ("error" in parsed) {
      setInputError(parsed.error);
      return;
    }
    setInputError(null);
    onSave(parsed.value);
  };

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={controlId} className="font-medium">
            {setting.label}
          </label>
          {overridden && <Badge variant="secondary">Changed here</Badge>}
          {setting.quotedByPrivacyPolicy && <Badge variant="outline">In the privacy policy</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">{setting.description}</p>
        {setting.quotedByPrivacyPolicy && (
          <p className="text-sm text-muted-foreground">The privacy policy describes this feature. If you change it for good, update the policy page too.</p>
        )}
        <p className="text-xs text-muted-foreground">
          <code>{setting.key}</code> · {describeSettingSource(setting)}
        </p>
        {inputError && (
          <p role="alert" className="text-sm text-destructive">
            {inputError}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {setting.type === "flag" ? (
          <>
            <Switch
              id={controlId}
              checked={setting.effectiveValue === "true"}
              disabled={disabled}
              onCheckedChange={(checked) => onSave(String(checked))}
            />
            <span className="w-7 text-sm text-muted-foreground" aria-hidden="true">
              {formatSettingValue(setting, setting.effectiveValue)}
            </span>
          </>
        ) : (
          <>
            <Input
              id={controlId}
              type="number"
              inputMode="numeric"
              min={setting.min}
              max={setting.max}
              step={1}
              value={draft}
              disabled={disabled}
              aria-invalid={inputError !== null}
              onChange={(event) => {
                setDraft(event.target.value);
                setInputError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") saveNumber();
              }}
              className="w-28"
            />
            <Button size="sm" disabled={disabled || draft.trim() === setting.effectiveValue} onClick={saveNumber}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </>
        )}
        {overridden && (
          <Button variant="outline" size="sm" disabled={disabled} onClick={onReset}>
            Use deployed value
          </Button>
        )}
      </div>
    </li>
  );
}
