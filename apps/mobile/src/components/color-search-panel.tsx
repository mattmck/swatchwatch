import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, SectionList, StyleSheet, View } from "react-native";
import { COLOR_FAMILIES, COLOR_FAMILY_LABELS, type ColorFamily, type Polish } from "swatchwatch-shared";
import { errorMessage, listColorPolishes, listOwnedColorPolishes } from "@/api/client";
import {
  catalogColorQuery,
  COLLECTION_FALLBACK_MIN,
  DEFAULT_LIGHTNESS_INDEX,
  gradeLabel,
  HUE_STOPS,
  LIGHTNESS_STEPS,
  matchesInOrder,
  pickerHex,
  rankByColor,
  toggleFamily,
  type ColorMatch,
} from "@/lib/color-search";
import { colorTitle, colorWords } from "@/lib/color-words";
import { useRowChanges } from "@/lib/row-changes";
import { keepShownExtras, replaceRow } from "@/lib/status-change";
import { useThermalWords } from "@/lib/thermal";
import { useRowsOnCollectionChange } from "@/lib/use-collection-changes";
import { useSetPolishStatus } from "@/lib/use-polish-status";
import { useTheme } from "@/theme/theme";
import { SearchRow } from "./search-row";
import { AppText, Chip, ErrorBanner, MIN_TOUCH_TARGET } from "./ui";

type Scope = "collection" | "catalog";
/** A hue stop index into `HUE_STOPS`, or `"neutral"`. */
type HueChoice = number | "neutral";

/** Mid-lightness names in wheel order ("coral", "teal"); two neighbors with one name get a number. */
function hueName(choice: HueChoice): string {
  if (choice === "neutral") return "Neutral";
  const names = HUE_STOPS.map((stop) => colorWords(pickerHex(stop, DEFAULT_LIGHTNESS_INDEX)));
  const same = names.flatMap((name, i) => (name === names[choice] ? [i] : []));
  return same.length > 1 ? `${names[choice]} ${same.indexOf(choice) + 1}` : names[choice];
}

interface Section {
  key: string;
  title: string | null;
  data: ColorMatch[];
}

/**
 * Search tab "By color" (#384): a 12-stop hue strip (+ neutral) and five lightness steps, color
 * family chips (`?family=`), and owned color polishes ranked by OKLAB distance to the picked
 * color with the dupe rule's HIGH / MEDIUM grade (a hex guessed from the color name ranks last
 * and shows "Estimated color" instead). "Catalog" switches to catalog rows, ranked
 * over the whole catalog on the server (`?nearHex=`; Add / ♡ through the add guard). With fewer than `COLLECTION_FALLBACK_MIN` owned
 * matches the catalog is listed under the collection, with a hint. `initialHex` seeds the
 * target (deep link `/search?hex=C0392B`).
 */
export function ColorSearchPanel({ initialHex }: { initialHex: string | null }) {
  const theme = useTheme();
  const thermal = useThermalWords();
  const [hue, setHue] = useState<HueChoice>(0);
  const [lightness, setLightness] = useState(DEFAULT_LIGHTNESS_INDEX);
  /** An exact hex from a deep link; cleared as soon as the user touches the picker. */
  const [seedHex, setSeedHex] = useState<string | null>(initialHex);
  const [families, setFamilies] = useState<ColorFamily[]>([]);
  const [scope, setScope] = useState<Scope>("collection");
  const [owned, setOwned] = useState<Polish[] | null>(null);
  /** What the API ranked for `query` (color and families); rows for another query are not shown. */
  const [catalogAnswer, setCatalogAnswer] = useState<{ query: string; rows: Polish[] } | null>(null);
  /** Request keys whose fetch has settled; loading = the current key has not settled yet. */
  const [ownedSettledKey, setOwnedSettledKey] = useState<string | null>(null);
  const [catalogSettledKey, setCatalogSettledKey] = useState<string | null>(null);
  const [ownedError, setOwnedError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // A new deep-link hex replaces the picker color (adjusting state during render, not in an effect).
  const [seenInitialHex, setSeenInitialHex] = useState(initialHex);
  if (initialHex !== seenInitialHex) {
    setSeenInitialHex(initialHex);
    if (initialHex) setSeedHex(initialHex);
  }

  const pickedHex = useMemo(
    () => seedHex ?? pickerHex(hue === "neutral" ? null : HUE_STOPS[hue], lightness),
    [seedHex, hue, lightness],
  );

  const applyChange = useCallback((id: string, next: Polish) => {
    setCatalogAnswer((now) => now && { ...now, rows: replaceRow(now.rows, id, next) });
    setOwned((rows) => {
      if (!rows) return rows;
      const shown = rows.find((r) => r.id === id);
      const without = rows.filter((r) => r.id !== id);
      return next.status === "owned" ? [...without, shown ? keepShownExtras(next, shown) : next] : without;
    });
  }, []);
  const { replace, load } = useRowChanges(applyChange);

  // Owned color polishes (refetched when the family chips change).
  const familyKey = families.join(",");
  const ownedRequestKey = `${familyKey}#${reloadToken}`;
  useEffect(() => {
    let cancelled = false;
    const fams = familyKey ? (familyKey.split(",") as ColorFamily[]) : [];
    load(listOwnedColorPolishes(fams), (rows) => {
      if (cancelled) return false;
      setOwned(rows);
      setOwnedError(null);
    })
      .catch((err: unknown) => {
        if (!cancelled) setOwnedError(errorMessage(err, "Couldn't load your collection."));
      })
      .finally(() => {
        if (!cancelled) setOwnedSettledKey(ownedRequestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [familyKey, ownedRequestKey, load]);

  const ownedFallback = owned !== null && owned.length < COLLECTION_FALLBACK_MIN;
  const wantCatalog = scope === "catalog" || ownedFallback;
  const catalogQuery = `${pickedHex}|${familyKey}`;
  const catalogRequestKey = `${catalogQuery}#${reloadToken}`;
  const catalog = catalogAnswer?.query === catalogQuery ? catalogAnswer.rows : null;

  // The catalog color polishes nearest the picked color, in the selected families if any
  // (debounced: tapping through hues should not fire a query per tap).
  useEffect(() => {
    if (!wantCatalog) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const fams = familyKey ? (familyKey.split(",") as ColorFamily[]) : [];
      load(listColorPolishes(catalogColorQuery(pickedHex, fams)), (res) => {
        if (cancelled) return false;
        setCatalogAnswer({ query: catalogQuery, rows: res.polishes });
        setCatalogError(null);
      })
        .catch((err: unknown) => {
          if (!cancelled) setCatalogError(errorMessage(err, "Couldn't load catalog shades."));
        })
        .finally(() => {
          if (!cancelled) setCatalogSettledKey(catalogRequestKey);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wantCatalog, pickedHex, familyKey, catalogQuery, catalogRequestKey, load]);

  const loadingOwned = ownedSettledKey !== ownedRequestKey;
  const loadingCatalog = catalogSettledKey !== catalogRequestKey;
  const loadError = ownedError ?? (wantCatalog ? catalogError : null);
  const error = actionError ?? loadError;

  const { pending, setStatus } = useSetPolishStatus(replace, setActionError);
  useRowsOnCollectionChange({ replace, reload: useCallback(() => setReloadToken((t) => t + 1), []) });

  const sections = useMemo<Section[]>(() => {
    const ownedMatches = owned ? rankByColor(owned, pickedHex) : [];
    if (scope === "catalog") {
      return [{ key: "catalog", title: null, data: catalog ? matchesInOrder(catalog, pickedHex) : [] }];
    }
    const out: Section[] = [{ key: "collection", title: ownedFallback ? "My collection" : null, data: ownedMatches }];
    if (ownedFallback && catalog) {
      const ownedIds = new Set(ownedMatches.map((m) => m.polish.id));
      const extra = matchesInOrder(
        catalog.filter((p) => !ownedIds.has(p.id) && p.status !== "owned"),
        pickedHex,
      );
      out.push({ key: "catalog", title: "From the catalog", data: extra });
    }
    return out;
  }, [owned, catalog, pickedHex, scope, ownedFallback]);

  const loading = loadingOwned || (wantCatalog && loadingCatalog);

  const header = (
    <View style={{ paddingHorizontal: theme.spacing(4), paddingBottom: theme.spacing(2), gap: theme.spacing(3) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3) }}>
        <View
          testID="color-target"
          style={{
            width: 44,
            height: 44,
            borderRadius: theme.radius.lg,
            backgroundColor: pickedHex,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
          }}
        />
        <View style={{ flex: 1 }}>
          <AppText style={{ fontWeight: "600" }}>
            {colorTitle(pickedHex)}
          </AppText>
          <AppText variant="tiny" muted>
            {seedHex ? "From a link · tap a color to change it" : "Pick a hue, then a shade"}
          </AppText>
        </View>
      </View>

      {/* 12 OKLCH hues + neutral, at the selected lightness, in rows of 44 pt targets. */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }} accessibilityRole="radiogroup" accessibilityLabel="Color">
        {[...HUE_STOPS.map((_, i) => i as HueChoice), "neutral" as const].map((choice) => {
          const hex = pickerHex(choice === "neutral" ? null : HUE_STOPS[choice], lightness);
          const selected = !seedHex && hue === choice;
          return (
            <Pressable
              key={String(choice)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={hueName(choice)}
              onPress={() => {
                setSeedHex(null);
                setHue(choice);
              }}
              style={{
                width: MIN_TOUCH_TARGET,
                height: MIN_TOUCH_TARGET,
                borderRadius: theme.radius.sm,
                backgroundColor: hex,
                borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                borderColor: selected ? theme.colors.foreground : theme.colors.border,
              }}
            />
          );
        })}
      </View>

      {/* Lightness: the selected hue at five lightness steps. */}
      <View style={{ flexDirection: "row", gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Lightness">
        {LIGHTNESS_STEPS.map((_, i) => {
          const hex = pickerHex(hue === "neutral" ? null : HUE_STOPS[hue], i);
          const selected = !seedHex && lightness === i;
          return (
            <Pressable
              key={i}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={["Darkest", "Dark", "Medium", "Light", "Lightest"][i] ?? `Step ${i + 1}`}
              onPress={() => {
                setSeedHex(null);
                setLightness(i);
              }}
              style={{
                flex: 1,
                height: MIN_TOUCH_TARGET,
                borderRadius: theme.radius.pill,
                backgroundColor: hex,
                borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                borderColor: selected ? theme.colors.foreground : theme.colors.border,
              }}
            />
          );
        })}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing(1.5) }}>
        {COLOR_FAMILIES.map((family) => (
          <Chip
            key={family}
            label={COLOR_FAMILY_LABELS[family]}
            selected={families.includes(family)}
            onPress={() => setFamilies((prev) => toggleFamily(prev, family))}
          />
        ))}
      </ScrollView>

      <View style={{ flexDirection: "row", gap: theme.spacing(2) }} accessibilityRole="tablist">
        <Chip label="My collection" role="tab" selected={scope === "collection"} onPress={() => setScope("collection")} />
        <Chip label="Catalog" role="tab" selected={scope === "catalog"} onPress={() => setScope("catalog")} />
      </View>

      {scope === "collection" && ownedFallback && (
        <AppText variant="tiny" muted testID="color-fallback-hint">
          {owned && owned.length === 0
            ? "None of your color polishes match these filters yet, so catalog shades are shown."
            : `Only ${owned?.length ?? 0} of your color polishes ${owned?.length === 1 ? "matches" : "match"}, so catalog shades are shown too.`}
        </AppText>
      )}
      {error && (
        <ErrorBanner
          message={error}
          onRetry={() => {
            setActionError(null);
            setReloadToken((t) => t + 1);
          }}
        />
      )}
      {loading && <ActivityIndicator color={theme.colors.primary} />}
    </View>
  );

  return (
    <SectionList
      sections={sections.filter((s) => s.data.length > 0)}
      keyExtractor={(item, index) => `${item.polish.id}:${index}`}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) =>
        section.title && section.data.length > 0 ? (
          <AppText variant="label" muted style={{ paddingHorizontal: theme.spacing(4), paddingTop: theme.spacing(3) }}>
            {section.title}
          </AppText>
        ) : null
      }
      renderItem={({ item }) => (
        <SearchRow
          polish={item.polish}
          pending={Boolean(pending[item.polish.id])}
          onSetStatus={(s) => {
            setActionError(null);
            void setStatus(item.polish, s);
          }}
          badge={
            <>
              {thermal.matched(item.polish, item.role) && (
                <AppText variant="tiny" muted>
                  {thermal.matched(item.polish, item.role)}
                </AppText>
              )}
              <GradeChip match={item} />
            </>
          }
        />
      )}
      ItemSeparatorComponent={() => <View style={{ height: 1, marginLeft: 84, backgroundColor: theme.colors.border }} />}
      ListEmptyComponent={
        // After a failed load nobody knows whether there are any; the header says so, with Retry.
        loading || loadError ? undefined : (
          <AppText muted style={{ padding: theme.spacing(4) }}>
            {families.length > 0 ? "Nothing in these color families yet." : "No color polishes to match yet."}
          </AppText>
        )
      }
      contentContainerStyle={{ paddingBottom: theme.spacing(6) }}
    />
  );
}

function GradeChip({ match }: { match: ColorMatch }) {
  if (match.estimated) return <Chip label="Estimated color" />;
  const label = gradeLabel(match.grade);
  if (!label) return null;
  return <Chip label={`${label} match`} tone={match.grade === "high" ? "success" : "warning"} />;
}
