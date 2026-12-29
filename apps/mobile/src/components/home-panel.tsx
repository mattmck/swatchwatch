import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import type { Manicure, Polish } from "swatchwatch-shared";
import { useAuth } from "@/auth/auth-provider";
import { usePlaceName } from "@/lib/place";
import { cacheWriter, readCache } from "@/lib/api-cache";
import { errorMessage, listAllPolishes, listPolishes } from "@/api/client";
import { GettingStarted } from "./getting-started";
import { isBrandNewCollection } from "@/lib/onboarding";
import { summarizeCollection, type CollectionSummary } from "@/lib/collection-summary";
import {
  buildPickManicure,
  createSeededRandom,
  pickForMe,
  pushPickHistory,
  suggestPairings,
  visiblePickReasons,
  type PairSuggestion,
  type PickResult,
  type RandomSource,
} from "@/lib/pick-for-me";
import { homeNewUserText, insightsButtonTitle } from "@/lib/entry-points";
import { MANI_ALREADY_REMOVED, maniNotUndoneText, maniUndoneText, withWearStat } from "@/lib/mani";
import { logWithOneTap, undoLog } from "@/lib/quick-log";
import { localIsoDate } from "@/lib/status";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useEntryPoints, useUserFeatures } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";
import { Swatch } from "./swatch";
import { AppText, Button, Card, Chip, ErrorBanner, MIN_TOUCH_TARGET, Notice } from "./ui";

interface HomeData {
  owned: Polish[];
  summary: CollectionSummary;
}

/** The rows changed one by one, with the counts that follow from them; the reload after a write confirms both. */
function withOwned(data: HomeData | null, change: (polish: Polish) => Polish): HomeData | null {
  if (!data) return data;
  const owned = data.owned.map(change);
  return { owned, summary: summarizeCollection(owned, data.summary.wishlist) };
}

/**
 * Top of the Collection tab: owned / wishlist / untried counts, "Pick for me" (the web's
 * weighting) and a one-tap "Log today's mani" for the pick, each with the features it belongs to
 * (`lib/entry-points.ts`). `refreshToken` reloads it
 * (pull-to-refresh); the previous numbers stay on screen while it does.
 */
export function HomePanel({ refreshToken, onRetry }: { refreshToken: number; onRetry: () => void }) {
  const theme = useTheme();
  const { user } = useAuth();
  const features = useUserFeatures();
  const placeName = usePlaceName();
  const show = useEntryPoints();
  const scope = user ? String(user.userId) : null;
  const [data, setData] = useState<HomeData | null>(null);
  /** Saved counts shown until the fresh ones arrive (stale-while-revalidate). */
  const [savedSummary, setSavedSummary] = useState<CollectionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pick, setPick] = useState<PickResult | null>(null);
  const [noPick, setNoPick] = useState(false);
  const [logging, setLogging] = useState(false);
  const [logged, setLogged] = useState<{ mani: Manicure; label: string; undoable: boolean } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const isMounted = useIsMounted();
  /** What an Undo came to, until the next pick or log. */
  const [undone, setUndone] = useState<string | null>(null);
  /** "Pair it": owned pairings for the current pick, and which of them to log with it. */
  const [pairings, setPairings] = useState<PairSuggestion<Polish>[]>([]);
  const [selectedPairs, setSelectedPairs] = useState<Set<string>>(new Set());
  const history = useRef<string[]>([]);
  const random = useRef<RandomSource | null>(null);

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void readCache<CollectionSummary>(scope, "home-summary").then((entry) => {
      if (entry && !cancelled) setSavedSummary(entry.data);
    });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  useEffect(() => {
    let cancelled = false;
    const save = cacheWriter();
    Promise.all([listAllPolishes({ status: ["owned"] }), listPolishes({ status: ["wishlist"], pageSize: 1 })])
      .then(([owned, wishlist]) => {
        if (cancelled) return;
        const summary = summarizeCollection(owned, wishlist.total);
        setData({ owned, summary });
        // A pick used up, sold or removed since is not one to wear.
        const stillOwned = new Map(owned.map((p) => [p.id, p]));
        // As it is now: it may have been moved to another place meanwhile (#1117).
        const refreshed = <T extends { polish: Polish }>(shown: T): T[] => {
          const polish = stillOwned.get(shown.polish.id);
          return polish ? [{ ...shown, polish }] : [];
        };
        setPick((now) => (now && refreshed(now)[0]) ?? null);
        setPairings((now) => now.flatMap(refreshed));
        if (scope) void save(scope, "home-summary", summary);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Couldn't load your collection summary."));
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken, scope]);

  const doPick = useCallback(() => {
    if (!data) return;
    random.current ??= createSeededRandom(Date.now());
    const result = pickForMe(data.owned, { now: Date.now(), random: random.current, exclude: history.current });
    setLogged(null);
    setUndone(null);
    setNoPick(result === null);
    setPick(result);
    const pairs = result ? suggestPairings(result.polish, data.owned) : [];
    setPairings(pairs);
    setSelectedPairs(new Set(pairs.map((p) => p.polish.id)));
    if (result) history.current = pushPickHistory(history.current, result.polish.id);
  }, [data]);

  function togglePair(id: string) {
    setSelectedPairs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function logPick() {
    if (!pick || !data) return;
    setLogging(true);
    setActionError(null);
    setUndone(null);
    try {
      const request = buildPickManicure(pick.polish, pairings, selectedPairs, localIsoDate());
      const { logged: entry, isRepeat, undoable } = await logWithOneTap(request);
      const stat = entry.wearStats.find((s) => s.shadeId === pick.polish.id);
      const extra = request.polishes.length - 1;
      setLogged({
        mani: entry,
        undoable,
        label: `${isRepeat ? "Already in today's log" : "Logged today's mani"}${extra > 0 ? ` with ${extra} more` : ""}${stat ? ` · worn ${stat.wearCount}×` : ""}`,
      });
      // Reflect the new wear stats so the next pick respects the cooldown.
      setData((prev) =>
        withOwned(prev, (p) => withWearStat(p, entry.wearStats)),
      );
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't log the mani."));
    } finally {
      setLogging(false);
    }
  }

  async function undoPick() {
    if (!logged) return;
    setUndoing(true);
    setActionError(null);
    const result = await undoLog(logged.mani);
    if (!isMounted()) return;
    setUndoing(false);
    if (result.kind === "deleted" || result.kind === "gone") {
      const stats = result.kind === "deleted" ? (result.wearStats ?? []) : [];
      // The server's stats, for the cooldown: an undo does not make a polish untried again.
      setData((prev) => withOwned(prev, (p) => withWearStat(p, stats)));
      setLogged(null);
      setUndone(result.kind === "gone" ? MANI_ALREADY_REMOVED : maniUndoneText(stats.find((s) => s.shadeId === pick?.polish.id), pick?.polish.productCategory));
    } else if (result.kind !== "cancelled") {
      setActionError(maniNotUndoneText(result));
      if (result.kind === "changed") setLogged({ ...logged, undoable: false });
    }
  }

  const summary = data?.summary ?? savedSummary ?? undefined;
  const checklist = summary ? <GettingStarted scope={scope} ownedCount={summary.owned} owned={data?.owned ?? []} /> : null;
  // Nothing owned or wishlisted yet: the checklist and one friendly line, no empty stats or buttons.
  if (isBrandNewCollection(summary)) {
    return (
      <View style={{ padding: theme.spacing(4), gap: theme.spacing(3) }} testID="home-new-user">
        {checklist}
        <AppText variant="small" muted style={{ textAlign: "center" }}>
          {homeNewUserText(features)}
        </AppText>
      </View>
    );
  }
  return (
    <View style={{ padding: theme.spacing(4), gap: theme.spacing(3) }}>
      {checklist}
      <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
        <Stat label="Owned" value={summary?.owned} />
        <Stat label="Wishlist" value={summary?.wishlist} />
        {show.homeUntried && (
          <Stat label="Untried" value={summary?.untried} hint={summary?.untriedPercent != null ? `${summary.untriedPercent}%` : undefined} />
        )}
      </View>

      {show.homeInsights && (
        <Button
          title={insightsButtonTitle(features)}
          variant="outline"
          compact
          onPress={() => router.push("/insights")}
          testID="home-insights"
        />
      )}

      {/* A failed refresh with saved counts on screen is already explained by the list's banner. */}
      {error && !summary && <ErrorBanner message={error} onRetry={onRetry} />}
      {actionError && <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />}

      {pick ? (
        <Card testID="pick-card">
          <AppText variant="label" muted>
            Wear this today
          </AppText>
          <View style={{ flexDirection: "row", gap: theme.spacing(3), alignItems: "center" }}>
            <Swatch polish={pick.polish} size={64} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="tiny" muted numberOfLines={1}>
                {pick.polish.brand}
                {placeName(pick.polish) ? ` · ${placeName(pick.polish)}` : ""}
              </AppText>
              <AppText variant="heading" numberOfLines={2}>
                {pick.polish.name}
              </AppText>
            </View>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5) }}>
            {visiblePickReasons(pick.reasons, show.triedState).map((reason) => (
              <Chip key={reason.kind} label={reason.label} tone={reason.kind === "untried" ? "brand" : "default"} />
            ))}
          </View>
          {pairings.length > 0 && (
            <View style={{ gap: theme.spacing(1.5) }} testID="pair-it">
              <AppText variant="label" muted>
                Pair it
              </AppText>
              {pairings.map((pairing) => (
                <PairRow
                  key={pairing.polish.id}
                  pairing={pairing}
                  selected={selectedPairs.has(pairing.polish.id)}
                  disabled={Boolean(logged)}
                  onToggle={show.homeLogMani ? () => togglePair(pairing.polish.id) : null}
                />
              ))}
            </View>
          )}
          {!show.homeLogMani ? null : logged ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <AppText variant="small" style={{ color: theme.colors.success, flex: 1 }}>
                {logged.label}
              </AppText>
              {logged.undoable && <Button title="Undo" accessibilityLabel="Undo logging today's mani" variant="outline" compact loading={undoing} onPress={() => void undoPick()} />}
            </View>
          ) : (
            <>
              {undone && <Notice message={undone} testID="pick-undone" />}
              <Button title="Log today's mani" variant="brand" loading={logging} onPress={() => void logPick()} testID="pick-log" />
            </>
          )}
          <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
            <Button title="Pick again" variant="outline" compact onPress={doPick} style={{ flex: 1 }} />
            <Button
              title="View"
              variant="outline"
              compact
              onPress={() => router.push({ pathname: "/polishes/[id]", params: { id: pick.polish.id } })}
              style={{ flex: 1 }}
            />
          </View>
        </Card>
      ) : (
        <Button
          title={noPick ? "Nothing owned to pick from yet" : "Pick for me"}
          variant="primary"
          disabled={!data || data.owned.length === 0}
          onPress={doPick}
          testID="pick-for-me"
        />
      )}
      {show.homeLooks && <Button title="Looks for today" variant="outline" onPress={() => router.push("/looks")} testID="open-looks" />}
      {show.homeGaps && <Button title="Collection gaps" variant="outline" onPress={() => router.push("/gaps")} testID="home-gaps" />}
    </View>
  );
}

/** One "Pair it" suggestion: tap to include / leave it out of the logged mani, or to open it when there is no log. */
function PairRow({
  pairing,
  selected,
  disabled,
  onToggle,
}: {
  pairing: PairSuggestion<Polish>;
  selected: boolean;
  disabled: boolean;
  onToggle: (() => void) | null;
}) {
  const theme = useTheme();
  const { polish } = pairing;
  const open = () => router.push({ pathname: "/polishes/[id]", params: { id: polish.id } });
  const highlighted = selected && onToggle !== null;
  return (
    <Pressable
      accessibilityRole={onToggle ? "checkbox" : "button"}
      accessibilityState={onToggle ? { checked: selected, disabled } : undefined}
      accessibilityLabel={`${pairing.label}: ${polish.brand} ${polish.name}`}
      accessibilityHint={onToggle ? "Include it in today's mani" : undefined}
      disabled={disabled && onToggle !== null}
      onPress={onToggle ?? open}
      onLongPress={open}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing(2.5),
        minHeight: MIN_TOUCH_TARGET,
        padding: theme.spacing(2),
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: highlighted ? theme.colors.primary : theme.colors.border,
        opacity: pressed ? 0.7 : selected || !onToggle ? 1 : 0.65,
      })}
    >
      <Swatch polish={polish} size={36} />
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant="small" style={{ fontWeight: "600" }} numberOfLines={1}>
          {polish.name}
        </AppText>
        <AppText variant="tiny" muted numberOfLines={1}>
          {polish.brand} · {pairing.label}
        </AppText>
      </View>
      {onToggle && (
        <AppText style={{ color: selected ? theme.colors.primary : theme.colors.mutedForeground, fontWeight: "700" }}>
          {selected ? "✓" : "+"}
        </AppText>
      )}
    </Pressable>
  );
}

function Stat({ label, value, hint }: { label: string; value: number | undefined; hint?: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.card,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: theme.radius.lg,
        padding: theme.spacing(3),
        gap: 2,
      }}
    >
      <AppText variant="title" testID={`stat-${label.toLowerCase()}`}>
        {value === undefined ? "–" : String(value)}
      </AppText>
      <AppText variant="tiny" muted>
        {label}
        {hint ? ` · ${hint}` : ""}
      </AppText>
    </View>
  );
}
