import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, View } from "react-native";
import { canLogAsWorn, type Manicure, type ManicureCreateRequest, type Polish } from "swatchwatch-shared";
import { useAuth } from "@/auth/auth-provider";
import { cacheWriter, MANIS_CACHE_KEY, readCache } from "@/lib/api-cache";
import { ApiError, errorMessage, getPolish, listManicures } from "@/api/client";
import { FeatureGate } from "@/components/feature-gate";
import { LogManiSheet } from "@/components/log-mani-sheet";
import { LookLine } from "@/components/look-line";
import { PrivateImage } from "@/components/private-image";
import { ResultBar, type Result } from "@/components/result-bar";
import { ColorDot } from "@/components/swatch";
import { EmptyState } from "@/components/empty-state";
import { AppText, Button, Card, CenteredState, Chip, ErrorBanner, Notice } from "@/components/ui";
import { newClientRequestId } from "@/lib/client-request-id";
import { lookAtManisAgain, outcomeUnknown } from "@/lib/collection-writes";
import { findNotLoggable } from "@/lib/fresh-mani";
import { deleteManiQuestion, dotOf, entryFromManicurePolish, formatWornOn, maniLoggedText, maniNotDeletedText, notLoggableText, ROLE_LABELS } from "@/lib/mani";
import { emptyManiList, isManiListLoading, MANI_PAGE_SIZE, maniListFor, maniListReducer, reloadPages } from "@/lib/mani-list";
import { confirmDestructive } from "@/lib/pick-photo";
import { deleteMani, restoreMani } from "@/lib/quick-log";
import { useRefreshOnCollectionChange } from "@/lib/use-collection-changes";
import { useIsMounted } from "@/lib/use-is-mounted";
import { useEntryPoints } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

/** Manis tab (web: `/manis`): the mani log, newest first, with a "Log a mani" sheet. */
export default function ManisScreenRoute() {
  return (
    <FeatureGate name="maniLog" tab>
      <ManisScreen />
    </FeatureGate>
  );
}

function ManisScreen() {
  const theme = useTheme();
  const { user } = useAuth();
  const show = useEntryPoints();
  const scope = user ? String(user.userId) : null;
  const { log, shade } = useLocalSearchParams<{ log?: string; shade?: string }>();
  /** `/manis?shade=<id>` (from a polish's wear history) limits the list to manis with that polish. */
  const filter = shade || "";
  const [state, dispatch] = useReducer(maniListReducer, filter, emptyManiList);
  const list = maniListFor(state, filter);
  const loading = isManiListLoading(list);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** What came of the last delete or its Undo; the list itself keeps its own error. */
  const [result, setResult] = useState<Result | null>(null);
  /** Manis being deleted. */
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(() => new Set());
  const [restoring, setRestoring] = useState(false);
  const isMounted = useIsMounted();
  /** A "Log a mani with this" link that did not work; `id` when trying again can help. */
  const [linkError, setLinkError] = useState<{ id: string | null; message: string } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [preselected, setPreselected] = useState<Polish | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * Request version: every load from page 1 starts a new one, and only the latest version may change
   * the list, so a slow older response can't overwrite a newer result. "Load more" belongs to the
   * version it started in.
   */
  const requestVersion = useRef(0);

  const load = useCallback(
    async (page: number, pages = 1): Promise<void> => {
      const save = cacheWriter();
      const version = page === 1 ? ++requestVersion.current : requestVersion.current;
      try {
        const res = await listManicures({ page, pageSize: MANI_PAGE_SIZE * pages, shadeId: filter || undefined });
        if (version !== requestVersion.current) return;
        dispatch({ type: "loaded", filter, page, pages, items: res.manicures, total: res.total });
        if (page === 1 && scope && !filter) {
          void save(scope, MANIS_CACHE_KEY, { items: withoutPhotoUrls(res.manicures.slice(0, MANI_PAGE_SIZE)), total: res.total });
        }
      } catch (err) {
        if (version === requestVersion.current) dispatch({ type: "failed", filter, message: errorMessage(err, "Couldn't load your manis.") });
      }
    },
    [filter, scope],
  );

  useEffect(() => {
    let cancelled = false;
    // Saved page 1 first (stale-while-revalidate); the reducer drops it once the server answered.
    if (scope && !filter) {
      void readCache<{ items: Manicure[]; total: number }>(scope, MANIS_CACHE_KEY).then((entry) => {
        if (entry && !cancelled) dispatch({ type: "restored", filter, items: entry.data.items, total: entry.data.total });
      });
    }
    void load(1);
    return () => {
      cancelled = true;
    };
  }, [filter, load, scope]);

  const loadedPages = reloadPages(list);
  // A mani logged or deleted anywhere (here too) shows up without a pull-to-refresh.
  useRefreshOnCollectionChange(
    useCallback(() => void load(1, loadedPages), [load, loadedPages]),
    { manisOnly: true },
  );

  // `/manis?log=<shadeId>` (from a polish) opens the sheet with that polish selected.
  useEffect(() => {
    if (!log) return;
    let cancelled = false;
    getPolish(log)
      .then((polish) => {
        if (cancelled) return;
        if (!canLogAsWorn(polish)) {
          setLinkError({ id: null, message: "Only a polish you own can be logged as worn." });
          return;
        }
        setLinkError(null);
        setPreselected(polish);
        setSheetOpen(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLinkError({ id: log, message: errorMessage(err, "Try again.") });
      })
      .finally(() => {
        if (!cancelled) router.setParams({ log: undefined });
      });
    return () => {
      cancelled = true;
    };
  }, [log]);

  async function remove(mani: Manicure) {
    setNotice(null);
    setResult(null);
    setDeleting((now) => new Set(now).add(mani.id));
    const outcome = await deleteMani(mani, (why) => confirmDestructive("Delete this mani?", deleteManiQuestion(mani.wornOn, why), "Delete"));
    if (!isMounted()) return;
    setDeleting((now) => new Set([...now].filter((id) => id !== mani.id)));
    if (outcome.kind === "cancelled") return;
    if (outcome.kind === "deleted" || outcome.kind === "gone") {
      // Not left to the reload: when that fails, the row still has to go.
      dispatch({ type: "removed", id: mani.id });
      const restore = outcome.kind === "deleted" ? outcome.restore : null;
      // One id for this mani, however often its Undo is tried.
      const request = restore && { ...restore, clientRequestId: newClientRequestId() };
      setResult({
        tone: "success",
        message: outcome.kind === "deleted" ? "Mani deleted." : "That mani was already deleted.",
        action: request ? { title: "Undo", accessibilityLabel: `Undo deleting the mani from ${formatWornOn(mani.wornOn)}`, run: () => void putBack(mani.id, request) } : undefined,
      });
    } else {
      setResult({
        tone: "error",
        message: maniNotDeletedText(outcome),
        action: outcome.kind === "changed" ? undefined : { title: "Try again", run: () => void remove(mani) },
      });
    }
    // The screens heard of a delete that was answered; of nothing else.
    if (outcome.kind !== "deleted" || !outcome.wearStats) lookAtManisAgain();
  }

  async function putBack(deletedId: string, request: ManicureCreateRequest & { clientRequestId: string }) {
    setRestoring(true);
    try {
      await restoreMani(deletedId, request);
      if (isMounted()) setResult({ tone: "success", message: "The mani is back in your log." });
    } catch (err) {
      const refused = err instanceof ApiError && !outcomeUnknown(err);
      const polish = refused ? await findNotLoggable(request.polishes.map((p) => String(p.shadeId)), getPolish).catch(() => null) : null;
      if (!isMounted()) return;
      setResult({
        tone: "error",
        message: polish
          ? `The mani wasn't put back. ${notLoggableText(polish)}`
          : `The mani ${refused ? "wasn't put back" : "may not be back yet"}. ${errorMessage(err, "Try again.")}`,
        action: polish ? undefined : { title: "Try again", run: () => void putBack(deletedId, request) },
      });
    } finally {
      if (isMounted()) setRestoring(false);
    }
  }

  const hasMore = list.items.length < list.total;
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={list.items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(3) }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.colors.primary}
            onRefresh={() => {
              setRefreshing(true);
              void load(1).finally(() => setRefreshing(false));
            }}
          />
        }
        onEndReached={() => {
          if (loading || loadingMore || !hasMore || list.page === 0) return;
          setLoadingMore(true);
          void load(list.page + 1).finally(() => setLoadingMore(false));
        }}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={
          <View style={{ gap: theme.spacing(3) }}>
            <Button
              title="Log a mani"
              variant="brand"
              onPress={() => {
                setPreselected(null);
                setNotice(null);
                setResult(null);
                setSheetOpen(true);
              }}
              testID="log-mani-open"
            />
            {filter !== "" && (
              <Chip
                label="Only manis with this polish ✕"
                accessibilityLabel="Only manis with this polish. Show all manis"
                onPress={() => router.setParams({ shade: undefined })}
              />
            )}
            {notice && <Notice message={notice} testID="manis-notice" />}
            {linkError && (
              <ErrorBanner
                message={linkError.id ? `Couldn't open that polish to log a mani with it. ${linkError.message}` : linkError.message}
                onRetry={linkError.id ? () => router.setParams({ log: linkError.id ?? undefined }) : undefined}
                onDismiss={() => setLinkError(null)}
                testID="manis-link-error"
              />
            )}
            {list.error && (
              <ErrorBanner
                message={list.saved ? `${list.error} Showing your last saved manis.` : list.error}
                onRetry={() => void load(1)}
                testID="manis-error"
              />
            )}
          </View>
        }
        renderItem={({ item }) => <ManiCard mani={item} deleting={deleting.has(item.id)} disabled={restoring} onDelete={() => void remove(item)} onPhotoRetry={() => void load(1, loadedPages)} />}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.colors.primary} /> : undefined}
        ListEmptyComponent={
          loading ? (
            <CenteredState loading />
          ) : list.error ? undefined : filter !== "" ? (
            <EmptyState
              testID="manis-empty-filtered"
              title="No manis with this polish yet"
              message="Log a mani with it and it shows up here."
              actions={[{ title: "Show all manis", onPress: () => router.setParams({ shade: undefined }) }]}
            />
          ) : (
            <EmptyState
              testID="manis-empty"
              title="Log your first mani"
              message={`Tap Log a mani above and each polish's wear count${show.manisCostPerWear ? ", last worn date and cost per wear" : " and last worn date"} fill in.`}
              actions={[{ title: "Pick from your collection", onPress: () => router.navigate("/") }]}
            />
          )
        }
      />
      <ResultBar result={result} busy={restoring} onDismiss={() => setResult(null)} testID="manis-result" />
      <LogManiSheet
        visible={sheetOpen}
        initialPolish={preselected}
        onClose={() => setSheetOpen(false)}
        onLogged={(mani, { withoutPhoto }) => {
          setSheetOpen(false);
          setNotice(maniLoggedText(mani.wornOn, { withoutPhoto }));
        }}
      />
    </View>
  );
}

function ManiCard({ mani, deleting, disabled, onDelete, onPhotoRetry }: { mani: Manicure; deleting: boolean; disabled: boolean; onDelete: () => void; onPhotoRetry: () => void }) {
  const theme = useTheme();
  return (
    <Card testID="mani-card">
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <AppText variant="heading">{formatWornOn(mani.wornOn)}</AppText>
        <Button title="Delete" variant="ghost" compact loading={deleting} disabled={disabled} onPress={onDelete} accessibilityLabel={`Delete the mani from ${formatWornOn(mani.wornOn)}`} />
      </View>
      {mani.photoUrl ? (
        <PrivateImage url={mani.photoUrl} compact style={{ width: 96, height: 96 }} accessibilityLabel={`Your mani photo from ${formatWornOn(mani.wornOn)}`} onRetry={onPhotoRetry} />
      ) : null}
      {mani.polishes.map((polish) => (
        <View key={`${polish.shadeId}:${polish.role}`} style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
          <ColorDot {...dotOf(entryFromManicurePolish(polish))} size={20} />
          <AppText variant="small" style={{ flex: 1 }} numberOfLines={1}>
            {polish.brand} — {polish.name}
          </AppText>
          {polish.role !== "color" && <Chip label={ROLE_LABELS[polish.role]} />}
        </View>
      ))}
      {mani.look && <LookLine look={mani.look} />}
      {mani.notes ? (
        <AppText variant="small" muted>
          {mani.notes}
        </AppText>
      ) : null}
    </Card>
  );
}

/**
 * The saved copy (AsyncStorage) never keeps photo capability URLs: they expire within hours and
 * private media references stay out of on-disk storage. Fresh responses bring them back.
 */
function withoutPhotoUrls(items: Manicure[]): Manicure[] {
  return items.map((m) => (m.photoUrl ? { ...m, photoUrl: null } : m));
}
