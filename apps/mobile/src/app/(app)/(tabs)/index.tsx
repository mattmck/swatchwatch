import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { NO_PLACE } from "swatchwatch-shared";
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, TextInput, View } from "react-native";
import { useAuth } from "@/auth/auth-provider";
import { HomePanel } from "@/components/home-panel";
import { CollectionFilterBar } from "@/components/collection-filter-bar";
import { EmptyState, startCollectionActions, goTo } from "@/components/empty-state";
import { PolishRow } from "@/components/polish-row";
import { AppText, CenteredState, Chip, ErrorBanner, MIN_TOUCH_TARGET } from "@/components/ui";
import {
  activeFilterCount,
  clearBarFilters,
  collectionViewKey,
  parseCollectionParams,
  setPreset,
  toPolishFilters,
  withoutPlace,
  withoutUntried,
  type CollectionView,
  type StatusPresetKey,
} from "@/lib/collection-filters";
import { COLLECTION_PRESETS } from "@/lib/status";
import { useRefreshOnCollectionChange } from "@/lib/use-collection-changes";
import { usePagedPolishes } from "@/lib/use-paged-polishes";
import { useEntryPoints } from "@/lib/use-user-features";
import { useStoragePlaces } from "@/lib/use-storage-places";
import { useWishlistValue } from "@/lib/use-wishlist-value";
import { useTheme } from "@/theme/theme";

/** Collection tab (web: `/polishes`): status presets, text filter, infinite scroll. */
export default function CollectionScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ status?: string; untried?: string; family?: string; category?: string; place?: string; sort?: string }>();
  const { triedState, storagePlaces } = useEntryPoints();
  const { places, answered: placesAnswered } = useStoragePlaces();
  const [chosenView, setView] = useState<CollectionView>(() => parseCollectionParams(params));
  const placeIsGone = !storagePlaces || (placesAnswered && chosenView.place !== NO_PLACE && !places.some(({ id }) => id === chosenView.place));
  const view = useMemo(() => {
    const tried = triedState ? chosenView : withoutUntried(chosenView);
    return placeIsGone ? withoutPlace(tried) : tried;
  }, [chosenView, triedState, placeIsGone]);
  // A deep link (`/?family=red&untried=1`) replaces the view when its params change.
  const linkKey = collectionViewKey(parseCollectionParams(params));
  const [seenLinkKey, setSeenLinkKey] = useState(linkKey);
  if (linkKey !== seenLinkKey) {
    setSeenLinkKey(linkKey);
    setView(parseCollectionParams(params));
  }
  const preset = view.preset;
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filters = useMemo(() => toPolishFilters(view, debounced), [view, debounced]);

  const { user } = useAuth();
  const list = usePagedPolishes(filters, user ? String(user.userId) : undefined);
  const [homeToken, setHomeToken] = useState(0);
  // Wishlist preset: what the wishlist adds up to in brand list prices (all wishlist rows).
  const { value: wishlistValue } = useWishlistValue(user ? String(user.userId) : undefined, preset === "wishlist", homeToken);
  const refreshAll = () => {
    setHomeToken((n) => n + 1);
    list.refresh();
  };
  // A write anywhere in the app shows up here (rows and Home counts) without a pull-to-refresh.
  const { reload: reloadList } = list;
  useRefreshOnCollectionChange(
    useCallback(() => {
      setHomeToken((n) => n + 1);
      reloadList();
    }, [reloadList]),
  );

  const header = (
    <View>
      <HomePanel refreshToken={homeToken} onRetry={refreshAll} />
      <View style={{ gap: theme.spacing(3) }}>
        <View style={{ paddingHorizontal: theme.spacing(4) }}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Filter by brand or shade"
            placeholderTextColor={theme.colors.mutedForeground}
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            accessibilityLabel="Filter your polishes"
            style={{
              borderWidth: 1,
              borderColor: theme.colors.input,
              borderRadius: theme.radius.lg,
              paddingHorizontal: theme.spacing(3),
              paddingVertical: theme.spacing(2.5),
              color: theme.colors.foreground,
              backgroundColor: theme.colors.card,
              fontSize: theme.font.body,
              minHeight: MIN_TOUCH_TARGET,
            }}
          />
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}
        >
          {COLLECTION_PRESETS.filter((p) => triedState || p.key !== "untried").map((p) => {
            // "Untried" is owned + the untried flag; "Owned" is owned without it.
            const selected = p.key === "untried" ? preset === "owned" && view.untried : p.key === preset && !(p.key === "owned" && view.untried);
            return (
              <Chip
                key={p.key}
                label={p.label}
                selected={selected}
                onPress={() =>
                  setView(
                    p.key === "untried"
                      ? { ...view, preset: "owned", untried: true }
                      : { ...setPreset(view, p.key as StatusPresetKey), untried: false },
                  )
                }
              />
            );
          })}
        </ScrollView>
        <CollectionFilterBar view={view} onChange={setView} showUntried={triedState} places={places} />
        {!list.loading && !list.error && (
          <AppText variant="tiny" muted style={{ paddingHorizontal: theme.spacing(4) }} testID="collection-total">
            {list.total} {list.total === 1 ? "polish" : "polishes"}
          </AppText>
        )}
        {preset === "wishlist" && wishlistValue && wishlistValue.summary && (
          <AppText
            variant="tiny"
            muted
            style={{ paddingHorizontal: theme.spacing(4) }}
            accessibilityLabel={`Wishlist value, brand list prices: ${wishlistValue.summary}`}
            testID="wishlist-value"
          >
            {wishlistValue.summary}
            {wishlistValue.hasPrices && wishlistValue.asOf ? ` · ${wishlistValue.asOf}` : ""}
          </AppText>
        )}
        {list.error && (
          <View style={{ paddingHorizontal: theme.spacing(4) }}>
            <ErrorBanner
              message={list.fromCache ? `${list.error} Showing your last saved list.` : list.error}
              onRetry={refreshAll}
            />
          </View>
        )}
      </View>
    </View>
  );

  return (
    <FlatList
      data={list.items}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <PolishRow polish={item} onPress={() => router.push({ pathname: "/polishes/[id]", params: { id: item.id } })} />
      )}
      ItemSeparatorComponent={() => <View style={{ height: 1, marginLeft: 84, backgroundColor: theme.colors.border }} />}
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.5}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={refreshAll} tintColor={theme.colors.primary} />}
      ListFooterComponent={
        list.loadingMore ? <ActivityIndicator style={{ margin: theme.spacing(4) }} color={theme.colors.primary} /> : undefined
      }
      ListEmptyComponent={
        list.loading ? (
          <CenteredState loading />
        ) : list.error ? undefined : debounced || activeFilterCount(view) > 0 ? (
          <EmptyState
            testID="collection-empty-filtered"
            title="No polishes match these filters"
            message={debounced ? `Nothing in this view matches “${debounced}”.` : "Nothing in this view matches these filters."}
            actions={[
              {
                title: "Clear filters",
                onPress: () => {
                  setSearch("");
                  setView(clearBarFilters(view));
                },
              },
            ]}
          />
        ) : preset === "wishlist" ? (
          <EmptyState
            testID="collection-empty-wishlist"
            title="Your wishlist is empty"
            message="Tap ♡ on any shade in the catalog to save it here."
            actions={[{ title: "Browse the catalog", onPress: () => goTo("/search") }]}
          />
        ) : preset === "owned" && !view.untried ? (
          <EmptyState
            testID="collection-empty"
            title="Build your collection"
            message="Add the polishes you own and they show up here."
            actions={startCollectionActions()}
          />
        ) : (
          <EmptyState
            testID="collection-empty-view"
            title="Nothing here yet"
            message="No polishes in this view yet. Add some from the catalog or scan a bottle."
            actions={[{ title: "Scan a bottle", onPress: () => router.navigate("/add") }]}
          />
        )
      }
      contentContainerStyle={{ paddingBottom: theme.spacing(6) }}
    />
  );
}
