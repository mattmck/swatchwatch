"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  FEATURE_AUDIENCES,
  USER_FEATURES,
  type AdminFeatureFlag,
  type AdminFeatureFlagUpdateRequest,
  type AdminUserListItem,
  type FeatureAudience,
} from "swatchwatch-shared";
import { X } from "lucide-react";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { listAdminFeatures, listAdminUsers, updateAdminFeature } from "@/lib/api";
import { featureStatusText } from "@/lib/admin-features";
import { loadErrorMessage } from "@/lib/offline";
import { refreshUserFeatures } from "@/lib/use-user-features";

const AUDIENCE_LABELS: Record<FeatureAudience, string> = {
  everyone: "Everyone",
  admins: "Admins only",
  users: "People I choose",
};

/** Admin Features tab (#969): a switch per feature and who sees it. Every change is saved at once. */
export function FeaturesTab() {
  const [features, setFeatures] = useState<AdminFeatureFlag[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listAdminFeatures().then(
      (response) => {
        if (!cancelled) setFeatures(response.features);
      },
      (err: unknown) => {
        if (!cancelled) setError(loadErrorMessage(err, "The features could not be loaded. Try again."));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const handleSaved = useCallback((saved: AdminFeatureFlag) => {
    setFeatures((current) => current?.map((feature) => (feature.name === saved.name ? saved : feature)) ?? null);
    // This browser's own navigation follows right away.
    void refreshUserFeatures();
  }, []);

  if (error) {
    return (
      <ErrorState
        title="The features didn't load"
        message={error}
        onRetry={() => {
          setError(null);
          setAttempt((value) => value + 1);
        }}
      />
    );
  }
  if (!features) return <BrandSpinner label="Loading features…" />;

  return (
    <section aria-labelledby="features-heading" className="space-y-4">
      <div>
        <h2 id="features-heading" className="heading-section">
          Features
        </h2>
        <p className="text-sm text-muted-foreground">
          Changes are saved at once and reach everyone within 30 seconds. A feature that is off has no links, and its
          page says it isn&apos;t available yet.
        </p>
      </div>
      <ul className="divide-y divide-border/60 rounded-2xl border bg-card">
        {features.map((feature) => (
          <FeatureRow key={feature.name} feature={feature} onSaved={handleSaved} />
        ))}
      </ul>
    </section>
  );
}

function FeatureRow({ feature, onSaved }: { feature: AdminFeatureFlag; onSaved: (saved: AdminFeatureFlag) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { label, description } = USER_FEATURES[feature.name];
  const id = `feature-${feature.name}`;

  async function save(change: AdminFeatureFlagUpdateRequest) {
    setSaving(true);
    setError(null);
    try {
      onSaved(await updateAdminFeature(feature.name, change));
    } catch (err: unknown) {
      setError(loadErrorMessage(err, "The change could not be saved. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="space-y-3 p-4" data-testid={id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-label`} className="font-semibold">
            {label}
          </h3>
          <p id={`${id}-description`} className="text-sm text-muted-foreground">
            {description}
          </p>
        </div>
        {/* The label makes the whole 44 px square press the switch. */}
        <label className="-mr-1 -mt-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
          <Switch
            checked={feature.enabled}
            disabled={saving}
            onCheckedChange={(enabled) => void save({ enabled })}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-description ${id}-status`}
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select
          value={feature.audience}
          disabled={saving}
          onValueChange={(audience) => void save({ audience: audience as FeatureAudience })}
        >
          <SelectTrigger aria-label={`Who sees ${label}`} className="min-h-11 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FEATURE_AUDIENCES.map((audience) => (
              <SelectItem key={audience} value={audience} className="min-h-11">
                {AUDIENCE_LABELS[audience]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${id}-status`} role="status" className="min-w-0 text-sm text-muted-foreground">
          {saving ? "Saving…" : featureStatusText(feature)}
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {feature.audience === "users" && (
        <FeaturePeople
          label={label}
          users={feature.users}
          disabled={saving}
          onChange={(userIds) => void save({ userIds })}
        />
      )}
    </li>
  );
}

const PEOPLE_FOUND_LIMIT = 5;

function personName(user: AdminUserListItem): string {
  return user.email ?? user.handle ?? `#${user.userId}`;
}

/** The people a feature is limited to: who is on the list, and a search to add more. */
function FeaturePeople({
  label,
  users,
  disabled,
  onChange,
}: {
  label: string;
  users: AdminFeatureFlag["users"];
  disabled: boolean;
  onChange: (userIds: number[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<AdminUserListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userIds = users.map((user) => user.userId);

  async function find(event: FormEvent) {
    event.preventDefault();
    if (!search.trim()) return;
    setSearching(true);
    setError(null);
    setFound(null);
    try {
      setFound((await listAdminUsers({ q: search, limit: PEOPLE_FOUND_LIMIT })).users);
    } catch (err: unknown) {
      setError(loadErrorMessage(err, "The search failed. Try again."));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg bg-muted p-3">
      {users.length > 0 && (
        <ul aria-label={`People who see ${label}`} className="space-y-1">
          {users.map((user) => (
            <li key={user.userId} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{user.label}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                disabled={disabled}
                aria-label={`Remove ${user.label} from ${label}`}
                onClick={() => onChange(userIds.filter((userId) => userId !== user.userId))}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(event) => void find(event)} className="flex gap-2">
        <Input
          type="search"
          className="h-11 min-w-0 flex-1"
          aria-label={`Find people to add to ${label}`}
          placeholder="Name, email or user id"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="submit" variant="outline" className="h-11" disabled={searching || !search.trim()}>
          {searching ? "Finding…" : "Find"}
        </Button>
      </form>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {found && (
        <div role="status">
          {found.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody found. People appear after their first sign-in.</p>
          ) : (
            <ul className="space-y-1">
              {found.map((user) => {
                const listed = userIds.includes(user.userId);
                return (
                  <li key={user.userId} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate">{personName(user)}</span>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 shrink-0"
                      disabled={disabled || listed}
                      aria-label={listed ? `${personName(user)} is on the list` : `Add ${personName(user)} to ${label}`}
                      onClick={() => onChange([...userIds, user.userId])}
                    >
                      {listed ? "Added" : "Add"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
