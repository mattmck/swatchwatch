import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ScrollView, View } from "react-native";
import {
  DEFAULT_VIBE,
  LOOK_FINISHES,
  LOOK_FINISH_LABELS,
  LOOK_MOODS,
  LOOK_MOOD_LABELS,
  LOOK_OCCASIONS,
  LOOK_OCCASION_LABELS,
  MAX_SAVED_LOOKS,
  SKIN_DEPTHS,
  SKIN_UNDERTONES,
  fillLooks,
  lookFillQueries,
  isEstimatedDisplayHex,
  lookReadiness,
  includedPolishId,
  lookMainAction,
  lookShareText,
  recommendLooks,
  shoppingListText,
  skinToneFrom,
  wantedShade,
  resolveProductCategory,
  type Look,
  type LookStep,
  type ManicureLook,
  type Polish,
  type PolishStatus,
  type SavedLook,
  type SavedLookStep,
  type LookFillQuery,
  type Vibe,
} from "swatchwatch-shared";
import { errorMessage, listAllPolishes, listPolishes, listSharedLookKeys } from "@/api/client";
import { useAuth } from "@/auth/auth-provider";
import { FeatureGate } from "@/components/feature-gate";
import { LogManiSheet } from "@/components/log-mani-sheet";
import { LookDetailsSheet, LookFeedbackLine, ShoppingListSheet, SwapSheet, type LookFeedback } from "@/components/look-sheets";
import { LookName } from "@/components/look-name";
import { Swatch } from "@/components/swatch";
import { EmptyState, startCollectionActions } from "@/components/empty-state";
import { AppText, Button, Card, CenteredState, Chip, ErrorBanner } from "@/components/ui";
import { usePlaceName } from "@/lib/place";
import { confirmAddWithDupes } from "@/lib/add-guard";
import { cacheWriter, readCache, writeCache } from "@/lib/api-cache";
import {
  applySwaps,
  deleteLookQuestion,
  fillState,
  maniEntriesFromLook,
  maniEntriesFromSavedLook,
  nextSeed,
  NO_SWAPS,
  parseCachedSkinTone,
  SKIN_TONE_CACHE_KEY,
  statusNow,
  stepsOwnedNow,
  toSavedLook,
  withoutFailedFills,
  withSwap,
  type CatalogFills,
  type MovedStatuses,
  type SwapOverrides,
} from "@/lib/looks";
import { openSavedLook, savedLookFacts, templateNameOf } from "@/lib/saved-look-view";
import { maniLoggedText, type ManiEntry } from "@/lib/mani";
import { confirmDestructive } from "@/lib/pick-photo";
import { useRefreshOnCollectionChange, useRowsOnCollectionChange } from "@/lib/use-collection-changes";
import { useIncludedPolish } from "@/lib/use-included-polish";
import { useLookPolishes } from "@/lib/use-look-polishes";
import { changeStatus } from "@/lib/use-polish-status";
import { useSavedLooks } from "@/lib/use-saved-looks";
import { useEntryPoints } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

/**
 * Looks (web: `/polishes/looks`): pick a vibe, get three complete looks built from the polishes
 * you own (the shared, seeded `recommendLooks`, no endpoint), with catalog gaps to Add or
 * wishlist. Shuffle changes the seed; Save keeps a look in the account (`/api/looks`); "Wear
 * this" opens the mani sheet with the owned steps and their roles. Per step, Swap trades in
 * another owned polish; Details (application order, finish notes, substitutions) and "What to
 * add" (buy links with brand list prices, ♡ through the add guard, per-currency subtotals, copy
 * list) open sheets; the card's main button is what is possible now (`lookReadiness`). A saved
 * look can be renamed in place and says when it was worn; Copy look puts the web's share text on the clipboard. What
 * comes of a tap is said on that look's card, or in the sheet while one is open. A request that
 * failed says so with Retry; it is never shown as an empty collection or an empty catalog.
 */

const SHARED_KEYS_TIMEOUT_MS = 3000;

type LookSheet = { kind: "swap" | "details" | "shop"; templateId: string; stepIndex?: number } | { kind: "shop-saved"; lookId: string };

export default function LooksScreenRoute() {
  return (
    <FeatureGate name="looks">
      <LooksScreen />
    </FeatureGate>
  );
}

function LooksScreen() {
  const theme = useTheme();
  const { user } = useAuth();
  const show = useEntryPoints();
  const scope = user ? String(user.userId) : null;
  const [vibe, setVibe] = useState<Vibe>(DEFAULT_VIBE);
  const [toppers, setToppers] = useState(true);
  const [seed, setSeed] = useState(() => nextSeed(0));
  /** Null until the collection arrived: nothing can be said about what is owned before. */
  const [owned, setOwned] = useState<Polish[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fills, setFills] = useState<CatalogFills>({});
  const [tab, setTab] = useState<"looks" | "saved">("looks");
  const account = useSavedLooks(scope);
  const { looks: saved, load: loadSaved } = account;
  /** What came of the last tap, and the look (template id or saved look id) it was about. */
  const [feedback, setFeedback] = useState<(LookFeedback & { lookId: string }) | null>(null);
  /** Looks being saved or deleted. */
  const [working, setWorking] = useState<ReadonlySet<string>>(() => new Set());
  /** Polishes whose status changed after their row was fetched, here or on another screen, by shade id. */
  const [moved, setMoved] = useState<MovedStatuses>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [wear, setWear] = useState<{ lookId: string; entries: ManiEntry[]; look: ManicureLook } | null>(null);
  const [overrides, setOverrides] = useState<SwapOverrides>(NO_SWAPS);
  const [sheet, setSheet] = useState<LookSheet | null>(null);

  const loadOwned = useCallback(() => {
    listAllPolishes({ status: ["owned"], sortBy: "createdAt", sortOrder: "desc" })
      .then((rows) => {
        setOwned(rows.filter((p) => p.status === "owned"));
        setLoadError(null);
      })
      .catch((err: unknown) => setLoadError(errorMessage(err, "Couldn't load your collection.")));
  }, []);
  useEffect(() => loadOwned(), [loadOwned]);
  // "Worn twice, last on …" follows the mani log, also when a mani is deleted there.
  useRefreshOnCollectionChange(useCallback(() => void loadSaved(), [loadSaved]), { manisOnly: true });

  // The remembered skin tone (per user, `api-cache`): restored once, rewritten so it doesn't lapse.
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    const save = cacheWriter();
    void readCache<unknown>(scope, SKIN_TONE_CACHE_KEY).then((entry) => {
      const skinTone = entry ? parseCachedSkinTone(entry.data) : null;
      if (cancelled || !skinTone) return;
      setVibe((current) => (current.skinTone ? current : { ...current, skinTone }));
      void save(scope, SKIN_TONE_CACHE_KEY, skinTone);
    });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  const changeVibe = useCallback(
    (next: Vibe) => {
      setVibe(next);
      // A cleared choice is stored as an empty object, which reads back as "none".
      if (scope && next.skinTone !== vibe.skinTone) void writeCache(scope, SKIN_TONE_CACHE_KEY, next.skinTone ?? {});
    },
    [scope, vibe.skinTone],
  );

  /** What is owned now: the list, without what was used up or sold since it was fetched. */
  const ownedNow = useMemo(() => new Map(owned?.filter((p) => statusNow(p, moved) === "owned").map((p) => [p.id, p])), [owned, moved]);
  // "Looks with this polish" (`/looks?with=<id>`, from its screen): every look has it, and its place in
  // the second pass is the one of the first. Without it they would be other looks, so they wait for it.
  const { with: withPolish } = useLocalSearchParams<{ with?: string }>();
  const includeId = includedPolishId(Array.isArray(withPolish) ? withPolish[0] : withPolish);
  const included = useIncludedPolish(includeId, owned ? ownedNow : null);
  const include = included.polish ?? undefined;
  const waitsForPolish = included.status === "loading" || included.status === "error";

  // Pass 1: owned polishes only. Its gaps decide which catalog rows to fetch.
  const ownedResult = useMemo(
    () => (owned && !waitsForPolish ? recommendLooks({ polishes: owned, vibe, seed, includeToppers: toppers, include }) : null),
    [owned, waitsForPolish, vibe, seed, toppers, include],
  );
  const gapQueries = useMemo(
    () => (ownedResult && !vibe.ownedOnly ? lookFillQueries(ownedResult.looks) : []),
    [ownedResult, vibe.ownedOnly],
  );
  useCatalogFills(gapQueries, fills, setFills);
  const gaps = useMemo(() => fillState(gapQueries, fills), [gapQueries, fills]);
  const catalogReady = !gaps.loading;
  const retryCatalog = () => setFills(withoutFailedFills);

  // Pass 2: the same looks, with catalog rows for the gaps.
  const result = useMemo(() => {
    if (!owned || !ownedResult) return null;
    return fillLooks(ownedResult, { polishes: owned, catalog: gaps.rows, vibe, seed, includeToppers: toppers, include });
  }, [owned, ownedResult, gaps.rows, vibe, seed, toppers, include]);

  // Swaps belong to one recommendation: Shuffle or a vibe change starts over, arriving catalog rows do not.
  const resultKey = `${JSON.stringify(vibe)}|${seed}|${toppers}|${includeId}`;
  const looks = useMemo(() => (result ? applySwaps(result.looks, overrides, resultKey, ownedNow) : []), [result, overrides, resultKey, ownedNow]);

  // Swap / Details sheets: catalog rows near the open look's colors (owned steps too) for "to buy"
  // substitutes. They feed only the sheets (`sheetPool`), never `recommendLooks`, so opening one
  // can't reshuffle the looks.
  const sheetTemplateId = sheet?.kind === "swap" || sheet?.kind === "details" ? sheet.templateId : null;
  const sheetQueries = useMemo(() => {
    const open = sheetTemplateId ? looks.find((l) => l.templateId === sheetTemplateId) : null;
    return open && !vibe.ownedOnly ? lookFillQueries([open], { includeOwned: true }) : [];
  }, [sheetTemplateId, looks, vibe.ownedOnly]);
  useCatalogFills(sheetQueries, fills, setFills);
  const sheetFills = useMemo(() => fillState(sheetQueries, fills), [sheetQueries, fills]);
  const sheetCatalog = { loading: sheetFills.loading, failed: sheetFills.failed, onRetry: retryCatalog };
  // Everything fetched so far, which includes what the looks themselves were filled from.
  const sheetPool = useMemo(
    () => (vibe.ownedOnly ? [] : fillState(Object.keys(fills).map((key) => ({ key })), fills).rows),
    [fills, vibe.ownedOnly],
  );
  const sheetLook = sheet && sheet.kind !== "shop-saved" ? (looks.find((l) => l.templateId === sheet.templateId) ?? null) : null;
  // A saved look has only names and colors: its shopping list needs the polishes that are not owned.
  const savedShop = sheet?.kind === "shop-saved" ? (saved?.find((l) => l.id === sheet.lookId) ?? null) : null;
  const savedShopPolishes = useLookPolishes(savedShop, ownedNow);
  const savedShopLook = useMemo(() => savedShop && openSavedLook(savedShop, savedShopPolishes.polishes), [savedShop, savedShopPolishes.polishes]);

  /** The names of the saved looks by key: the user's own for the ones they renamed. */
  const savedNames = useMemo(() => new Map(saved?.map((s) => [s.id, s.name])), [saved]);

  const say = (lookId: string, tone: LookFeedback["tone"], text: string) => setFeedback({ lookId, tone, text });
  const dismissFeedback = () => setFeedback(null);

  const noteStatus = useCallback((id: string, polish: Polish) => setMoved((m) => ({ ...m, [id]: polish.status ?? null })), []);
  useRowsOnCollectionChange({
    replace: noteStatus,
    reload: useCallback(() => {
      // Something changed, nobody knows what: ask for the catalog rows again.
      setFills({});
      setMoved({});
    }, []),
  });
  // The looks are built from what is owned; a change made on this screen must not deal new ones.
  useRefreshOnCollectionChange(loadOwned, { behindOnly: true });

  async function setStatus(lookId: string, polish: Polish, status: PolishStatus) {
    setBusy((b) => new Set(b).add(polish.id));
    setFeedback(null);
    // The row may be older than what this screen knows about the polish.
    const shown = { ...polish, status: statusNow(polish, moved) };
    try {
      const change = await changeStatus(shown, status, confirmAddWithDupes);
      if (change.kind === "cancelled") return;
      noteStatus(polish.id, change.polish);
      if (change.kind === "outdated") say(lookId, "error", change.message);
      else say(lookId, "success", `${polish.name} is ${change.polish.status === "wishlist" ? "on your wishlist" : "in your collection"}.`);
    } catch (err) {
      say(lookId, "error", `${polish.name} wasn't ${status === "wishlist" ? "wishlisted" : "added"}. ${errorMessage(err, "Try again.")}`);
    } finally {
      setBusy((b) => {
        const next = new Set(b);
        next.delete(polish.id);
        return next;
      });
    }
  }

  /** One save or delete of a look at a time. */
  async function work(id: string, task: () => Promise<void>) {
    if (working.has(id)) return;
    setWorking((w) => new Set(w).add(id));
    setFeedback(null);
    try {
      await task();
    } finally {
      setWorking((w) => new Set([...w].filter((other) => other !== id)));
    }
  }

  const save = (look: Look, entry: SavedLook) =>
    work(entry.id, async () => {
      try {
        await account.save(entry);
        say(look.templateId, "success", "Saved.");
      } catch (err) {
        say(look.templateId, "error", errorMessage(err, "Couldn't save that look."));
      }
    });

  // What was said before belongs to another place: a sheet opens and closes with nothing said.
  function openSheet(next: LookSheet) {
    setFeedback(null);
    setSheet(next);
  }
  function closeSheet() {
    setFeedback(null);
    setSheet(null);
  }

  function swap(look: Look, stepIndex: number, polish: Polish) {
    setOverrides((current) => withSwap(current, resultKey, look.templateId, stepIndex, polish));
  }

  /** Copy text to the clipboard and say so (or that it failed). */
  async function copy(lookId: string, text: string, done: string) {
    try {
      await Clipboard.setStringAsync(text);
      say(lookId, "success", done);
    } catch {
      say(lookId, "error", "Couldn't copy to the clipboard.");
    }
  }

  async function remove(look: SavedLook) {
    await work(look.id, async () => {
      // Asked now: a link can be made or turned off on the web at any time. It must not hold up the question.
      const slow = new Promise<null>((resolve) => setTimeout(() => resolve(null), SHARED_KEYS_TIMEOUT_MS));
      const sharedKeys = await Promise.race([listSharedLookKeys().catch(() => null), slow]);
      if (!(await confirmDestructive("Delete this saved look?", deleteLookQuestion(look, sharedKeys), "Delete"))) return;
      try {
        await account.remove(look.id);
      } catch (err) {
        say(look.id, "error", errorMessage(err, "Couldn't delete that look."));
      }
    });
  }

  /** True when the look has the new name on this device; the card says when the account does not. */
  async function rename(look: SavedLook, name: string): Promise<boolean> {
    setFeedback(null);
    const outcome = await account.rename(look.id, name);
    if (outcome.kind === "refused") say(look.id, "error", `The look wasn't renamed. ${outcome.message}`);
    else if (outcome.kind === "renamed") say(look.id, "success", `Now called ${name}.`);
    return outcome.kind !== "refused";
  }

  const ownedIds = useMemo(() => owned && new Set(owned.map((p) => p.id)), [owned]);
  /** The steps as they are owned now, which can be more or fewer than when the look was built or saved. */
  const stepsNow = <S extends LookStep | SavedLookStep>(steps: readonly S[]) => stepsOwnedNow(steps, ownedIds, moved);

  const colorPolishes = owned?.filter((p) => resolveProductCategory(p) === "color").length;
  const feedbackFor = (lookId: string) =>
    feedback?.lookId === lookId && !sheet ? <LookFeedbackLine feedback={feedback} onDismiss={dismissFeedback} /> : null;

  return (
    <>
      <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", gap: theme.spacing(2) }} accessibilityRole="tablist">
          <Chip label="Looks" role="tab" selected={tab === "looks"} onPress={() => setTab("looks")} />
          <Chip
            label={saved ? `Saved (${saved.length}/${MAX_SAVED_LOOKS})` : "Saved"}
            accessibilityLabel={saved ? `Saved, ${saved.length} of ${MAX_SAVED_LOOKS}` : undefined}
            role="tab"
            selected={tab === "saved"}
            onPress={() => setTab("saved")}
          />
        </View>

        {tab === "looks" && !owned ? (
          loadError ? (
            <ErrorBanner
              message={`${loadError} Looks are built from what you own.`}
              onRetry={() => {
                setLoadError(null);
                loadOwned();
              }}
              testID="looks-load-error"
            />
          ) : (
            <CenteredState loading title="Mixing your looks…" />
          )
        ) : tab === "looks" && colorPolishes === 0 && !includeId ? (
          <EmptyState
            testID="looks-empty"
            title="Looks need polishes to work with"
            message="Add a few color polishes you own and SwatchWatch builds complete looks from them."
            actions={startCollectionActions()}
          />
        ) : tab === "looks" ? (
          <>
            {includeId && <IncludeNotice included={included} found={!result || looks.length > 0} ownedOnly={vibe.ownedOnly} />}
            <VibePicker vibe={vibe} toppers={toppers} onVibe={changeVibe} onToppers={setToppers} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <Button title="Shuffle" variant="outline" compact onPress={() => setSeed((s) => nextSeed(s))} testID="looks-shuffle" />
              <AppText variant="tiny" muted style={{ flex: 1 }}>
                {result ? `From ${result.ownedCount} owned ${result.ownedCount === 1 ? "polish" : "polishes"}` : ""}
                {!catalogReady && !vibe.ownedOnly ? " · finding catalog shades…" : ""}
              </AppText>
            </View>
            {gaps.failed && (
              <ErrorBanner
                message="Some catalog shades couldn't be loaded, so a step may miss its polish."
                onRetry={retryCatalog}
                testID="looks-catalog-error"
              />
            )}
            {included.status === "loading" && <CenteredState loading title="Mixing your looks…" />}
            {result?.shortfall && !include && (
              <AppText variant="small" muted>
                Only {looks.length} look{looks.length === 1 ? "" : "s"} fit{looks.length === 1 ? "s" : ""} this vibe from what you own
                {vibe.ownedOnly ? ". Turn off Owned only to fill the gaps from the catalog." : "."}
              </AppText>
            )}
            {result && looks.length === 0 && !include && (
              <CenteredState title="No looks yet" message="Try another vibe, or turn off Owned only." />
            )}
            {looks.map((look) => {
              const entry = toSavedLook(look, vibe, new Date(0));
              const steps = stepsNow(look.steps);
              const wearing = maniEntriesFromLook({ steps });
              const { wear: wearable, missing } = lookReadiness({ steps });
              const toAdd = steps.filter((step) => step.source !== "owned").length;
              const canWear = show.looksWear && wearing.length > 0;
              // One main button, the rest is quieter.
              const main = lookMainAction({ wear: wearable, toAdd, canWear });
              const wearThis = () => setWear({ lookId: look.templateId, entries: wearing, look: { key: entry.id, name: savedNames.get(entry.id) ?? look.name } });
              const shop = () => openSheet({ kind: "shop", templateId: look.templateId });
              const details = () => openSheet({ kind: "details", templateId: look.templateId });
              return (
                <LookCard
                  key={look.templateId}
                  name={look.name}
                  description={look.description}
                  meta={`${DIFFICULTY_LABELS[look.difficulty]} · ${look.minutes} min`}
                  steps={steps}
                  missing={missing}
                  moved={moved}
                  busy={busy}
                  onStatus={(polish, status) => void setStatus(look.templateId, polish, status)}
                  feedback={feedbackFor(look.templateId)}
                  onSwap={(stepIndex) => openSheet({ kind: "swap", templateId: look.templateId, stepIndex })}
                  extras={
                    <>
                      {main !== "wear" && canWear && wearable === "partly" && <WearButton name={look.name} quiet onPress={wearThis} />}
                      {main !== "shop" && toAdd > 0 && <ShopButton count={toAdd} name={look.name} quiet onPress={shop} />}
                      {main !== "details" && <Button title="Details" variant="ghost" compact accessibilityLabel={`Details of ${look.name}`} onPress={details} testID="looks-details" />}
                      <Button
                        title="Copy look"
                        variant="ghost"
                        compact
                        // No web origin on mobile, so unlike the web there is no vibe/seed link at the end.
                        onPress={() => void copy(look.templateId, lookShareText(look, vibe), "Look copied. Paste it into a message to share it.")}
                        testID="looks-copy"
                      />
                    </>
                  }
                  actions={
                    <>
                      {main === "wear" ? (
                        <WearButton name={look.name} onPress={wearThis} />
                      ) : main === "shop" ? (
                        <ShopButton count={toAdd} name={look.name} onPress={shop} />
                      ) : (
                        <Button title="How to do it" variant="brand" compact accessibilityLabel={`How to do it: ${look.name}`} onPress={details} style={{ flex: 1 }} />
                      )}
                      <Button
                        title={savedNames.has(entry.id) ? "Saved ✓" : "Save"}
                        variant="outline"
                        compact
                        disabled={savedNames.has(entry.id)}
                        loading={working.has(entry.id)}
                        onPress={() => void save(look, entry)}
                      />
                    </>
                  }
                />
              );
            })}
          </>
        ) : (
          <>
            {account.error ? (
              <ErrorBanner
                message={saved ? `${account.error} These may be out of date.` : account.error}
                onRetry={() => void loadSaved()}
                testID="looks-saved-error"
              />
            ) : !saved ? (
              <CenteredState loading message="Loading your saved looks…" />
            ) : saved.length === 0 ? (
              <CenteredState title="No saved looks" message="Save a look you like and it will be here, on the web too." />
            ) : null}
            {saved && saved.length > 0 && !owned && loadError && (
              <ErrorBanner
                message={`${loadError} What you need for these looks can't be said until then.`}
                onRetry={() => {
                  setLoadError(null);
                  loadOwned();
                }}
                testID="looks-owned-error"
              />
            )}
            {saved?.map((look) => {
              const steps = stepsNow(look.steps);
              const wearing = maniEntriesFromSavedLook({ steps });
              // Before the collection is known the look only says what was owned when it was saved.
              const { wear: wearable, missing } = owned ? lookReadiness({ steps }) : { wear: "no", missing: loadError ? null : "Checking what you own…" };
              const toAdd = owned ? steps.filter((step) => step.source !== "owned").length : 0;
              const canWear = show.looksWear && owned !== null && wearing.length > 0;
              const facts = savedLookFacts(look);
              const wearThis = () => setWear({ lookId: look.id, entries: wearing, look: { key: look.id, name: look.name } });
              const shop = () => openSheet({ kind: "shop-saved", lookId: look.id });
              const nameWaits = look.id in account.waitingNames && !account.sending.has(look.id);
              return (
                <LookCard
                  key={look.id}
                  name={look.name}
                  title={<LookName look={look} onRename={(name) => rename(look, name)} />}
                  description={`${facts.from} · ${facts.saved}`}
                  meta={show.looksWear && facts.worn ? facts.worn : undefined}
                  steps={steps}
                  missing={missing}
                  moved={moved}
                  busy={busy}
                  feedback={
                    <>
                      {nameWaits && (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }} accessibilityLiveRegion="polite" testID="look-name-waits">
                          <AppText variant="small" style={{ flex: 1 }}>
                            New name not in your account yet
                          </AppText>
                          <Button title="Try again" variant="outline" compact accessibilityLabel={`Try again to save the name ${look.name}`} onPress={() => void account.sendWaiting(look.id)} />
                        </View>
                      )}
                      {account.refusedNames[look.id] && (
                        <ErrorBanner message={account.refusedNames[look.id]} onDismiss={() => account.forgetRefusal(look.id)} testID="look-name-refused" />
                      )}
                      {feedbackFor(look.id)}
                    </>
                  }
                  extras={
                    canWear && (wearable === "partly" || (wearable === "ready" && toAdd > 0)) ? (
                      wearable === "partly" ? (
                        <WearButton name={look.name} quiet onPress={wearThis} />
                      ) : (
                        <ShopButton count={toAdd} name={look.name} quiet onPress={shop} />
                      )
                    ) : undefined
                  }
                  actions={
                    <>
                      {canWear && wearable === "ready" ? (
                        <WearButton name={look.name} onPress={wearThis} />
                      ) : toAdd > 0 ? (
                        <ShopButton count={toAdd} name={look.name} onPress={shop} />
                      ) : null}
                      <Button
                        title="Delete"
                        accessibilityLabel={`Delete ${look.name}`}
                        variant="outline"
                        compact
                        loading={working.has(look.id)}
                        onPress={() => void remove(look)}
                      />
                    </>
                  }
                />
              );
            })}
          </>
        )}
      </ScrollView>
      <SwapSheet
        look={sheet?.kind === "swap" ? sheetLook : null}
        stepIndex={sheet?.kind === "swap" ? (sheet.stepIndex ?? null) : null}
        pool={sheetPool}
        vibe={vibe}
        catalog={sheetCatalog}
        onSwap={(stepIndex, polish) => sheetLook && swap(sheetLook, stepIndex, polish)}
        onClose={closeSheet}
      />
      <LookDetailsSheet
        look={sheet?.kind === "details" ? sheetLook : null}
        pool={sheetPool}
        vibe={vibe}
        catalog={sheetCatalog}
        onSwap={(stepIndex, polish) => sheetLook && swap(sheetLook, stepIndex, polish)}
        onClose={closeSheet}
      />
      <ShoppingListSheet
        look={savedShopLook ?? (sheet?.kind === "shop" && sheetLook ? { ...sheetLook, steps: stepsNow(sheetLook.steps) } : null)}
        catalog={savedShop ? savedShopPolishes : null}
        moved={moved}
        busy={busy}
        feedback={feedback}
        onDismissFeedback={dismissFeedback}
        onWishlist={(polish) => void setStatus(savedShop?.id ?? sheetLook?.templateId ?? "", polish, "wishlist")}
        // A list is copied to be sent: it has the look's own title, never the user's name for it.
        onCopy={(look) => void copy(savedShop?.id ?? look.templateId, shoppingListText(savedShop ? { ...look, name: templateNameOf(savedShop) } : look), "Shopping list copied.")}
        onClose={closeSheet}
      />
      <LogManiSheet
        visible={wear !== null}
        initialEntries={wear?.entries}
        look={wear?.look}
        onClose={() => setWear(null)}
        onLogged={(mani, { withoutPhoto }) => {
          setWear(null);
          if (wear) say(wear.lookId, "success", maniLoggedText(mani.wornOn, { withoutPhoto }));
        }}
      />
    </>
  );
}

/** What "Looks with this polish" is showing, or why it cannot, and the way back to looks with any polish. */
function IncludeNotice({ included, found, ownedOnly }: { included: ReturnType<typeof useIncludedPolish>; found: boolean; ownedOnly: boolean }) {
  const theme = useTheme();
  const anyPolish = <Button title="Show looks with any polish" variant="outline" compact onPress={() => router.setParams({ with: undefined })} />;
  if (included.status === "loading" || included.status === "none") return null;
  if (included.status === "error") {
    return (
      <View style={{ gap: theme.spacing(2) }}>
        <ErrorBanner message="Couldn't load the polish these looks are for." onRetry={included.retry} testID="looks-with-error" />
        {anyPolish}
      </View>
    );
  }
  const { polish } = included;
  const text = !polish
    ? "That polish isn't here any more, so these are looks with any polish."
    : found
      ? `Looks with ${polish.name} by ${polish.brand}.`
      : ownedOnly && polish.status !== "owned"
        ? `You don't own ${polish.name} by ${polish.brand}, and Owned only is on.`
        : `None of our looks has a place for ${polish.name} by ${polish.brand}${ownedOnly ? " with only polishes you own" : ""}.`;
  return (
    <Card testID="looks-with">
      <AppText variant="small" accessibilityLiveRegion="polite">
        {text}
      </AppText>
      {anyPolish}
    </Card>
  );
}

/** Fetch the requests nothing is known about yet; a failure is kept as one, so it can be said and retried. */
function useCatalogFills(queries: readonly LookFillQuery[], fills: CatalogFills, setFills: Dispatch<SetStateAction<CatalogFills>>) {
  useEffect(() => {
    const missing = queries.filter((q) => !(q.key in fills));
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(
      missing.map((q) =>
        listPolishes(q.filters).then(
          (res) => [q.key, res.polishes] as const,
          () => [q.key, "failed"] as const,
        ),
      ),
    ).then((entries) => {
      if (!cancelled) setFills((current) => ({ ...current, ...Object.fromEntries(entries) }));
    });
    return () => {
      cancelled = true;
    };
  }, [queries, fills, setFills]);
}

const UNDERTONE_LABELS = { cool: "Cool", neutral: "Neutral", warm: "Warm" } as const;
const DEPTH_LABELS = { fair: "Fair", light: "Light", medium: "Medium", tan: "Tan", deep: "Deep" } as const;

function VibePicker({
  vibe,
  toppers,
  onVibe,
  onToppers,
}: {
  vibe: Vibe;
  toppers: boolean;
  onVibe: (vibe: Vibe) => void;
  onToppers: (on: boolean) => void;
}) {
  const theme = useTheme();
  const row = { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5) } as const;
  return (
    <View style={{ gap: theme.spacing(3) }}>
      <View style={{ gap: theme.spacing(1.5) }}>
        <AppText variant="label" muted>
          Occasion
        </AppText>
        <View style={row}>
          {LOOK_OCCASIONS.map((o) => (
            <Chip key={o} label={LOOK_OCCASION_LABELS[o]} selected={vibe.occasion === o} onPress={() => onVibe({ ...vibe, occasion: o })} />
          ))}
        </View>
      </View>
      <View style={{ gap: theme.spacing(1.5) }}>
        <AppText variant="label" muted>
          Mood
        </AppText>
        <View style={row}>
          {LOOK_MOODS.map((m) => (
            <Chip key={m} label={LOOK_MOOD_LABELS[m]} selected={vibe.mood === m} onPress={() => onVibe({ ...vibe, mood: m })} />
          ))}
        </View>
      </View>
      <View style={{ gap: theme.spacing(1.5) }}>
        <AppText variant="label" muted>
          Finish
        </AppText>
        <View style={row}>
          <Chip label="Any" selected={vibe.finish === null} onPress={() => onVibe({ ...vibe, finish: null })} />
          {LOOK_FINISHES.map((f) => (
            <Chip key={f} label={LOOK_FINISH_LABELS[f]} selected={vibe.finish === f} onPress={() => onVibe({ ...vibe, finish: vibe.finish === f ? null : f })} />
          ))}
        </View>
      </View>
      <View style={{ gap: theme.spacing(1.5) }}>
        <AppText variant="label" muted>
          Skin tone (optional)
        </AppText>
        <View style={row}>
          <Chip label="Any" selected={!vibe.skinTone} onPress={() => onVibe({ ...vibe, skinTone: null })} />
          {SKIN_UNDERTONES.map((u) => (
            <Chip
              key={u}
              label={UNDERTONE_LABELS[u]}
              selected={vibe.skinTone?.undertone === u}
              onPress={() => onVibe({ ...vibe, skinTone: skinToneFrom(u, vibe.skinTone?.depth ?? null) })}
            />
          ))}
        </View>
        {vibe.skinTone && (
          <View style={row}>
            {SKIN_DEPTHS.map((d) => (
              <Chip
                key={d}
                label={DEPTH_LABELS[d]}
                selected={vibe.skinTone?.depth === d}
                onPress={() => onVibe({ ...vibe, skinTone: skinToneFrom(vibe.skinTone?.undertone ?? null, d) })}
              />
            ))}
          </View>
        )}
      </View>
      <View style={row}>
        <Chip label="Owned only" selected={vibe.ownedOnly} onPress={() => onVibe({ ...vibe, ownedOnly: !vibe.ownedOnly })} />
        <Chip label="Include toppers" selected={toppers} onPress={() => onToppers(!toppers)} />
      </View>
    </View>
  );
}

const DIFFICULTY_LABELS: Record<Look["difficulty"], string> = { easy: "Easy", medium: "Medium", advanced: "Advanced" };

/** Log a mani with the look; `quiet` when it is not the card's main button. */
function WearButton({ name, quiet, onPress }: { name: string; quiet?: boolean; onPress: () => void }) {
  return <Button title="Wear this" variant={quiet ? "ghost" : "brand"} compact accessibilityLabel={`Wear this: ${name}`} onPress={onPress} style={quiet ? undefined : { flex: 1 }} testID="looks-wear" />;
}

function ShopButton({ count, name, quiet, onPress }: { count: number; name: string; quiet?: boolean; onPress: () => void }) {
  return (
    <Button
      title={`What to add (${count})`}
      variant={quiet ? "ghost" : "brand"}
      compact
      accessibilityLabel={`What to add (${count}) for ${name}`}
      onPress={onPress}
      style={quiet ? undefined : { flex: 1 }}
      testID="looks-shop"
    />
  );
}

/** What a card shows per step: a fresh look has the polish row, a saved one only its snapshot text. */
type StepView = Pick<LookStep, "role" | "label" | "hex" | "source"> & {
  targetHex?: string;
  polish?: Polish | null;
  brand?: string;
  name?: string;
  /** Polishes that can replace this step (fresh looks only); Swap shows when there are any. */
  alternatives?: readonly Polish[];
};

/** A look: swatch strip, steps (Owned ✓ / Add / ♡) and actions. Saved looks pass steps without polishes. */
function LookCard({
  name,
  title,
  description,
  meta,
  steps,
  missing,
  moved,
  busy,
  onStatus,
  onSwap,
  extras,
  feedback,
  actions,
}: {
  name: string;
  /** In place of the plain name. */
  title?: ReactNode;
  description: string;
  meta?: string;
  steps: StepView[];
  /** One line on what the user does not own yet. */
  missing?: string | null;
  moved: MovedStatuses;
  busy: ReadonlySet<string>;
  onStatus?: (polish: Polish, status: PolishStatus) => void;
  /** Open the Swap sheet for a step (fresh looks only). */
  onSwap?: (stepIndex: number) => void;
  /** Detail buttons between the steps and the main actions. */
  extras?: ReactNode;
  /** What came of a tap on this card. */
  feedback?: ReactNode;
  actions: ReactNode;
}) {
  const theme = useTheme();
  const placeName = usePlaceName();
  return (
    <Card testID="look-card">
      <View style={{ gap: 2 }}>
        {title ?? (
          <AppText variant="heading" accessibilityRole="header">
            {name}
          </AppText>
        )}
        <AppText variant="small" muted>
          {description}
        </AppText>
        {meta && (
          <AppText variant="tiny" muted>
            {meta}
          </AppText>
        )}
      </View>
      <View style={{ flexDirection: "row", gap: theme.spacing(1.5) }} accessibilityLabel={`${name} colors`}>
        {steps.map((step, i) => (
          <Swatch key={`${step.role}:${i}`} hex={step.hex} imageUrl={step.polish?.swatchImageUrl} size={44} />
        ))}
      </View>
      <View style={{ gap: theme.spacing(2.5) }}>
        {steps.map((step, i) => {
          const polish = step.polish;
          const status = polish ? statusNow(polish, moved) : undefined;
          const brand = polish?.brand ?? step.brand;
          const shade = polish?.name ?? step.name;
          return (
            <View key={`${step.role}:${i}`} style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              <Swatch hex={step.hex} extraColors={polish?.extraColors} size={28} rounded="full" />
              <View style={{ flex: 1 }}>
                <AppText variant="tiny" muted numberOfLines={1}>
                  {step.label}
                </AppText>
                <AppText variant="small" style={{ fontWeight: "600" }} numberOfLines={1}>
                  {shade ? `${brand ? `${brand} — ` : ""}${shade}` : `Any ${wantedShade({ role: step.role, targetHex: step.targetHex ?? step.hex })}`}
                </AppText>
                {polish && isEstimatedDisplayHex(polish) && (
                  <AppText variant="tiny" muted>
                    Estimated color
                  </AppText>
                )}
                {polish && placeName(polish) && (
                  <AppText variant="tiny" muted numberOfLines={1}>
                    Lives in {placeName(polish)}
                  </AppText>
                )}
                {onSwap && step.source === "owned" && step.alternatives?.length === 0 && (
                  <AppText variant="tiny" muted>
                    Nothing else you own fits here
                  </AppText>
                )}
              </View>
              {onSwap && step.alternatives && step.alternatives.length > 0 && (
                <Button title="Swap" variant="ghost" compact accessibilityLabel={`Swap ${step.label}`} onPress={() => onSwap(i)} />
              )}
              {onStatus && polish && step.source !== "owned" ? (
                status === "owned" ? (
                  <Chip label="Owned ✓" tone="success" />
                ) : status === "wishlist" ? (
                  <Chip label="♡ Wishlist" tone="brand" />
                ) : (
                  <View style={{ flexDirection: "row", gap: theme.spacing(1) }}>
                    <Button title="Add" variant="outline" compact accessibilityLabel={`Add ${shade} to your collection`} disabled={busy.has(polish.id)} onPress={() => onStatus(polish, "owned")} />
                    <Button
                      title="♡"
                      variant="outline"
                      compact
                      accessibilityLabel={`Add ${shade} to wishlist`}
                      disabled={busy.has(polish.id)}
                      onPress={() => onStatus(polish, "wishlist")}
                    />
                  </View>
                )
              ) : step.source === "owned" ? (
                <Chip label="Owned ✓" tone="success" />
              ) : step.source === "catalog" ? (
                <Chip label="To add" tone="warning" />
              ) : (
                <Chip label="To find" tone="warning" />
              )}
            </View>
          );
        })}
      </View>
      {missing && (
        <AppText variant="small" muted testID="look-missing">
          {missing}
        </AppText>
      )}
      {extras ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>{extras}</View> : null}
      {feedback}
      <View style={{ flexDirection: "row", gap: theme.spacing(2) }}>{actions}</View>
    </Card>
  );
}
