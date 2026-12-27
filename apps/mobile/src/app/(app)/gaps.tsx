import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View, type ScrollViewInstance } from "react-native";
import { isEstimatedDisplayHex, LIGHTNESS_BAND_ORDER, type GapCellSupply, type Polish } from "swatchwatch-shared";
import { useAuth } from "@/auth/auth-provider";
import { errorMessage, getGapSquares, listOwnedColorPolishes, listPolishes } from "@/api/client";
import { EmptyState, startCollectionActions } from "@/components/empty-state";
import { FeatureGate } from "@/components/feature-gate";
import { PolishRow } from "@/components/polish-row";
import { SearchRow } from "@/components/search-row";
import { AppText, Button, Card, CenteredState, Chip, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import { cacheWriter, GAPS_CACHE_KEY, readCache } from "@/lib/api-cache";
import {
  BAND_LABELS,
  buildGapMap,
  GAPS_MIN_OWNED,
  placePolishes,
  polishesText,
  readableTextOn,
  SQUARE_CATALOG_ROWS,
  squaresToFill,
  type GapMap,
  type GapSquare,
  type PlacedPolish,
  type SquareState,
} from "@/lib/gaps";
import { hexRouteParam } from "@/lib/goes-with";
import { useRowChanges } from "@/lib/row-changes";
import { replaceRow } from "@/lib/status-change";
import { useRefreshOnCollectionChange, useRowsOnCollectionChange } from "@/lib/use-collection-changes";
import { useSetPolishStatus } from "@/lib/use-polish-status";
import { useTheme } from "@/theme/theme";

/** What the screen draws: one hex per owned color polish, and the polishes once the server answered. */
interface Collection {
  hexes: string[];
  /** Null = the saved copy, which keeps only the colors. */
  placed: PlacedPolish[] | null;
  withoutColor: number;
}

export default function GapsScreenRoute() {
  return (
    <FeatureGate name="gapMap">
      <GapsScreen />
    </FeatureGate>
  );
}

/**
 * Collection gaps (web: the Gap Map, `/polishes/gaps`): a hue × lightness map of the owned color
 * polishes. Tapping a square lists the polishes on it and the nearest ones the catalog can add;
 * "What to add next" names only squares the catalog can fill (`GET /api/catalog/gap-squares`). The
 * catalog itself is never downloaded. The colors are saved per user, so the map opens offline.
 */
function GapsScreen() {
  const theme = useTheme();
  const { user } = useAuth();
  const scope = user ? String(user.userId) : null;
  const [collection, setCollection] = useState<Collection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [supply, setSupply] = useState<Record<string, GapCellSupply> | null>(null);
  const [supplyFailed, setSupplyFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const panelY = useRef(0);
  const requestVersion = useRef(0);

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void readCache<string[]>(scope, GAPS_CACHE_KEY).then((entry) => {
      // Never over a fresh response that arrived first.
      if (entry && !cancelled) setCollection((now) => now ?? { hexes: entry.data, placed: null, withoutColor: 0 });
    });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  const load = useCallback(async () => {
    const save = cacheWriter();
    const version = ++requestVersion.current;
    const isCurrent = () => version === requestVersion.current;
    const owned = listOwnedColorPolishes().then(
      (polishes) => {
        if (!isCurrent()) return;
        const next = placePolishes(polishes);
        setCollection(next);
        setError(null);
        if (scope) void save(scope, GAPS_CACHE_KEY, next.hexes);
      },
      (err: unknown) => {
        if (isCurrent()) setError(errorMessage(err, "Couldn't load your collection."));
      },
    );
    const squares = getGapSquares().then(
      (res) => {
        if (!isCurrent()) return;
        setSupply(res.squares);
        setSupplyFailed(false);
      },
      () => {
        if (isCurrent()) setSupplyFailed(true);
      },
    );
    await Promise.all([owned, squares]);
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);
  useRefreshOnCollectionChange(useCallback(() => void load(), [load]));

  const retry = () => {
    setError(null);
    setSupplyFailed(false);
    void load();
  };

  const map = useMemo(() => (collection ? buildGapMap(collection.hexes) : null), [collection]);
  const toFill = useMemo(() => (map && supply ? squaresToFill(map, supply) : null), [map, supply]);

  if (!map || !collection) {
    if (error) {
      return (
        <View style={{ padding: theme.spacing(4) }}>
          <ErrorBanner message={error} onRetry={retry} testID="gaps-error" />
        </View>
      );
    }
    return <CenteredState loading title="Sorting your colors…" />;
  }

  if (collection.hexes.length < GAPS_MIN_OWNED && !error) {
    return (
      <EmptyState
        testID="gaps-empty"
        title="Your gap map needs a few more polishes"
        message={`Add at least ${GAPS_MIN_OWNED} color polishes (you have ${collection.hexes.length}) and this map shows the colors you have plenty of and the ones you're missing.`}
        actions={startCollectionActions()}
      />
    );
  }

  const square = selected ? map.byKey.get(selected) : undefined;
  const select = (key: string) => {
    setSelected(key);
    // The list is below the map: bring it into view once it is laid out.
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, panelY.current - 12), animated: true }), 50);
  };

  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={theme.colors.primary}
          onRefresh={() => {
            setRefreshing(true);
            void load().finally(() => setRefreshing(false));
          }}
        />
      }
    >
      {error && (
        <ErrorBanner message={collection.placed ? error : `${error} Showing your last saved map.`} onRetry={retry} testID="gaps-error" />
      )}

      <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>
        <Stat label={collection.hexes.length === 1 ? "Polish" : "Polishes"} value={collection.hexes.length} />
        <Stat label="Colors with none" value={map.noneCount} />
        <Stat label="With just a few" value={map.fewCount} />
      </View>

      <GapGrid map={map} selected={selected} onSelect={select} />
      {collection.withoutColor > 0 && (
        <AppText variant="small" muted>
          {polishesText(collection.withoutColor)} without a known color {collection.withoutColor === 1 ? "is" : "are"} not on the map.
        </AppText>
      )}

      <View onLayout={(e) => (panelY.current = e.nativeEvent.layout.y)} style={{ gap: theme.spacing(4) }}>
        {square && (
          <SquarePanel
            key={square.key}
            square={square}
            owned={collection.placed?.filter((item) => item.squareKey === square.key) ?? null}
            onClose={() => setSelected(null)}
          />
        )}
      </View>

      <View style={{ gap: theme.spacing(2) }}>
        <AppText variant="heading" accessibilityRole="header">
          What to add next
        </AppText>
        {toFill ? (
          toFill.length === 0 ? (
            <AppText muted>Nothing stands out: you have your share of every color the catalog has.</AppText>
          ) : (
            toFill.map((item) => <SuggestionRow key={item.key} square={item} onShow={() => select(item.key)} />)
          )
        ) : supplyFailed ? (
          <ErrorBanner message="Couldn't check what the catalog has." onRetry={retry} testID="gaps-supply-error" />
        ) : (
          <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Checking the catalog" />
        )}
      </View>
    </ScrollView>
  );
}

const STATE_TEXT: Record<SquareState, string> = { none: "None yet", few: "Just a few", covered: "Covered" };

/** One row per hue with its name, dark to light: five squares of at least 44 pt fit a 375 pt phone. */
function GapGrid({ map, selected, onSelect }: { map: GapMap; selected: string | null; onSelect: (key: string) => void }) {
  const theme = useTheme();
  const labelWidth = 76;
  return (
    <View style={{ gap: theme.spacing(1) }}>
      <View style={{ flexDirection: "row", gap: theme.spacing(1), alignItems: "flex-end" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ width: labelWidth }} />
        {LIGHTNESS_BAND_ORDER.map((band) => (
          <AppText key={band} variant="tiny" muted style={{ flex: 1, textAlign: "center" }}>
            {BAND_LABELS[band]}
          </AppText>
        ))}
      </View>
      {map.rows.map((row) => (
        <View key={row.hueLabel} style={{ flexDirection: "row", gap: theme.spacing(1), alignItems: "center" }}>
          <AppText
            variant="tiny"
            muted
            style={{ width: labelWidth }}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {row.hueLabel.replace("/", " / ")}
          </AppText>
          {row.squares.map((square) => (
            <Square key={square.key} square={square} selected={square.key === selected} onPress={() => onSelect(square.key)} />
          ))}
        </View>
      ))}
      <View
        accessible
        accessibilityLabel="A filled square is covered, one with a strip of color has just a few, an empty one with a dot has none yet"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(4), marginTop: theme.spacing(2) }}
      >
        {(["covered", "few", "none"] as const).map((state) => (
          <View key={state} style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(1.5) }}>
            <View style={[squareFrame(theme, state, theme.colors.primary), { width: 18, height: 18 }]}>
              <SquareMark state={state} hex={theme.colors.primary} />
            </View>
            <AppText variant="tiny" muted>
              {STATE_TEXT[state]}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

function squareFrame(theme: ReturnType<typeof useTheme>, state: SquareState, hex: string) {
  return {
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: state === "covered" ? hex : theme.colors.card,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  } as const;
}

/** The color of a square that is not filled with it: a strip along the bottom, or a dot. */
function SquareMark({ state, hex }: { state: SquareState; hex: string }) {
  if (state === "covered") return null;
  return state === "few" ? (
    <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "28%", backgroundColor: hex }} />
  ) : (
    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hex }} />
  );
}

function Square({ square, selected, onPress }: { square: GapSquare; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={square.label}
      accessibilityHint="Shows your polishes in this color and ones to add"
      accessibilityState={{ selected }}
      onPress={onPress}
      testID={`gap-${square.key}`}
      style={({ pressed }) => [
        squareFrame(theme, square.state, square.seedHex),
        { flex: 1, minHeight: MIN_TOUCH_TARGET, opacity: pressed ? 0.7 : 1 },
        selected && { borderWidth: 3, borderColor: theme.colors.foreground },
      ]}
    >
      <SquareMark state={square.state} hex={square.seedHex} />
      {square.count > 0 && (
        <AppText
          variant="small"
          style={{
            fontWeight: "700",
            color: square.state === "covered" ? readableTextOn(square.seedHex) : theme.colors.foreground,
            marginBottom: square.state === "few" ? 10 : 0,
          }}
        >
          {square.count}
        </AppText>
      )}
    </Pressable>
  );
}

/** The selected square: what is owned there, and the nearest polishes the catalog can add to it. */
function SquarePanel({ square, owned, onClose }: { square: GapSquare; owned: PlacedPolish[] | null; onClose: () => void }) {
  const theme = useTheme();
  const [catalog, setCatalog] = useState<{ rows: Polish[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const { key, seedHex } = square;
  const { replace, load } = useRowChanges(
    useCallback((id: string, next: Polish) => setCatalog((now) => now && { ...now, rows: replaceRow(now.rows, id, next) }), []),
  );

  useEffect(() => {
    let cancelled = false;
    load(listPolishes({ gap: key, availability: "not-owned", nearHex: [seedHex], pageSize: SQUARE_CATALOG_ROWS }), (res) => {
      if (cancelled) return false;
      setCatalog({ rows: res.polishes, total: res.total });
      setError(null);
    }).catch((err: unknown) => !cancelled && setError(errorMessage(err, "Couldn't load polishes to add.")));
    return () => {
      cancelled = true;
    };
  }, [key, seedHex, attempt, load]);

  const { pending, setStatus } = useSetPolishStatus(replace, setActionError);
  useRowsOnCollectionChange({ replace, reload: useCallback(() => setAttempt((n) => n + 1), []) });

  return (
    <Card testID="gap-square" style={{ paddingHorizontal: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3), paddingHorizontal: theme.spacing(4) }}>
        <View style={{ width: 28, height: 28, borderRadius: theme.radius.md, backgroundColor: seedHex, borderWidth: 1, borderColor: theme.colors.border }} />
        <View style={{ flex: 1 }}>
          <AppText variant="heading" accessibilityRole="header">
            {square.name}
          </AppText>
          <AppText variant="small" muted>
            {square.count === 0 ? "None yet" : `You own ${polishesText(square.count)}`}
          </AppText>
        </View>
        <Button title="Close" variant="ghost" compact accessibilityLabel={`Close ${square.name}`} onPress={onClose} />
      </View>
      {owned?.map(({ polish, estimated }) => (
        <PolishRow
          key={polish.id}
          polish={polish}
          note={estimated ? "Estimated color" : undefined}
          onPress={() => router.push({ pathname: "/polishes/[id]", params: { id: polish.id } })}
        />
      ))}
      <View style={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}>
        <AppText variant="label" muted>
          To add
        </AppText>
        {actionError && <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />}
        {error ? (
          <ErrorBanner
            message={error}
            onRetry={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            testID="gap-square-error"
          />
        ) : !catalog ? (
          <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Looking for polishes to add" />
        ) : catalog.rows.length === 0 ? (
          <AppText variant="small" muted>
            The catalog has no other polishes in this color yet.
          </AppText>
        ) : null}
      </View>
      {!error &&
        catalog?.rows.map((polish) => (
          <SearchRow
            key={polish.id}
            polish={polish}
            pending={Boolean(pending[polish.id])}
            onSetStatus={(status) => {
              setActionError(null);
              void setStatus(polish, status);
            }}
            badge={isEstimatedDisplayHex(polish) ? <Chip label="Estimated color" /> : null}
          />
        ))}
      <Button
        title={catalog && catalog.total > catalog.rows.length ? `Search this color (${catalog.total} in the catalog)` : "Search this color"}
        variant="outline"
        compact
        // `at` makes a second tap a new link: Search may have been switched to Text since.
        onPress={() => router.navigate({ pathname: "/search", params: { hex: hexRouteParam(seedHex), at: String(Date.now()) } })}
        style={{ marginHorizontal: theme.spacing(4) }}
      />
    </Card>
  );
}

function SuggestionRow({ square, onShow }: { square: GapSquare; onShow: () => void }) {
  const theme = useTheme();
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3) }}>
        <View style={{ width: 40, height: 40, borderRadius: theme.radius.md, backgroundColor: square.seedHex, borderWidth: 1, borderColor: theme.colors.border }} />
        <View style={{ flex: 1, gap: 1 }}>
          <AppText style={{ fontWeight: "600" }}>{square.name}</AppText>
          <AppText variant="tiny" muted>
            {square.count === 0 ? "None yet" : `Only ${square.count} so far`}
          </AppText>
        </View>
        <Button title="Show" variant="outline" compact accessibilityLabel={`Show ${square.name.toLowerCase()} to add`} onPress={onShow} />
      </View>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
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
      <AppText variant="title">{value}</AppText>
      <AppText variant="tiny" muted>
        {label}
      </AppText>
    </View>
  );
}
