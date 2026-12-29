import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import {
  canBeInLook,
  canLogAsWorn,
  COLOR_SOURCE_WORDS,
  countsForWear,
  knownColors,
  quickLogRequest,
  resolveDisplayHex,
  resolveShownFinishes,
  shownCollection,
  type ColorSource,
  type Manicure,
  type Polish,
  type PolishUpdateRequest,
  type PolishDupesResponse,
} from "swatchwatch-shared";
import {
  errorMessage,
  getPolish,
  getPolishDupes,
  updatePolish,
} from "@/api/client";
import { useAuth } from "@/auth/auth-provider";
import { DupeList } from "@/components/dupe-list";
import { EditDetailsSheet } from "@/components/edit-details-sheet";
import { GoesWith } from "@/components/goes-with";
import { NailPhotoSection } from "@/components/nail-photo-section";
import { PlaceLine } from "@/components/place-line";
import { WearHistory } from "@/components/wear-history";
import { ColorDot, Swatch } from "@/components/swatch";
import { AppText, Button, Card, CenteredState, Chip, ErrorBanner, Notice } from "@/components/ui";
import { cacheWriter, readCache } from "@/lib/api-cache";
import { formatBuyPriceLine } from "@/lib/buy-price";
import { outcomeUnknown } from "@/lib/collection-writes";
import { colorTitle } from "@/lib/color-words";
import { dupesTitle, splitDupes } from "@/lib/dupes";
import { logWithOneTap, undoLog } from "@/lib/quick-log";
import { finishLabel } from "@/lib/finishes";
import { MANI_ALREADY_REMOVED, maniNotUndoneText, maniUndoneText, wearLine, withWearStat } from "@/lib/mani";
import {
  applyEditPatch,
  changedMeanwhileMessage,
  defaultCurrency,
  draftFor,
  formatPurchaseLine,
  initialEditForm,
  isPatchSaved,
  isShadeIdentityTaken,
  placeOf,
  SHADE_IDENTITY_TAKEN_MESSAGE,
  type PolishEditErrors,
  type PolishEditForm,
} from "@/lib/polish-edit";
import { bottlesText } from "@/lib/saved-message";
import {
  heldBottles,
  isOwnedPolish,
  localIsoDate,
  POLISH_STATUS_LABELS,
  statusActionsFor,
  type StatusAction,
} from "@/lib/status";
import { removalText } from "@/lib/off-wishlist";
import { confirmDestructive } from "@/lib/pick-photo";
import { PolishKeepsChangingError } from "@/lib/polish-write";
import { useRowChanges } from "@/lib/row-changes";
import { keepShownExtras } from "@/lib/status-change";
import { isUndoable, type StatusMove } from "@/lib/status-undo";
import { useRowsOnCollectionChange } from "@/lib/use-collection-changes";
import { useIsMounted } from "@/lib/use-is-mounted";
import { changePolish, changeStatus, takeOffWishlist, undoStatus } from "@/lib/use-polish-status";
import { useThermalWords } from "@/lib/thermal";
import { useEntryPoints } from "@/lib/use-user-features";
import { useTheme } from "@/theme/theme";

type Busy = "status" | "undo-status" | "tried" | "mani" | "undo" | "edit" | null;

/** api-cache key (per user) of the currency last saved with a purchase price. */
const LAST_CURRENCY_KEY = "last-purchase-currency";

/** Polish detail (web: `/polishes/detail?id=`): swatches, finishes, status actions, mani log. */
export default function PolishDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [polish, setPolish] = useState<Polish | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The change of status that `notice` is about, while it can be undone here: any other message takes it away. */
  const [move, setMove] = useState<{ said: string; move: StatusMove } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  /** The mani the button logged, while it can be undone here. */
  const [loggedMani, setLoggedMani] = useState<{ mani: Manicure; text: string; undoable: boolean } | null>(null);
  const [dupes, setDupes] = useState<PolishDupesResponse | null>(null);
  const { user } = useAuth();
  const scope = user ? String(user.userId) : null;
  const show = useEntryPoints();
  const thermal = useThermalWords();
  const isMounted = useIsMounted();
  const [editForm, setEditForm] = useState<PolishEditForm | null>(null);
  const [offeredCurrency, setOfferedCurrency] = useState("");
  const [editErrors, setEditErrors] = useState<PolishEditErrors | undefined>(undefined);
  /** Why the last save did not work, said in the reopened sheet: the page behind it is not seen. */
  const [editFailure, setEditFailure] = useState<string | null>(null);
  /** Statuses and bottle counts this screen sent without an answer: they may be saved. */
  const unansweredPlaces = useRef(new Set<string>());

  const { replace, load: loadRow } = useRowChanges(
    useCallback((changedId: string, next: Polish) => setPolish((now) => (now?.id === changedId ? keepShownExtras(next, now) : now)), []),
  );

  const load = useCallback(async () => {
    try {
      await loadRow(getPolish(id), setPolish);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Couldn't load this polish."));
    }
  }, [id, loadRow]);

  useEffect(() => {
    let cancelled = false;
    loadRow(getPolish(id), (loaded) => {
      if (cancelled) return false;
      setPolish(loaded);
    }).catch((err: unknown) => {
      if (!cancelled) setError(errorMessage(err, "Couldn't load this polish."));
    });
    return () => {
      cancelled = true;
    };
  }, [id, loadRow]);

  // This screen can be open twice in the stack ("Goes with"), and Manis and Rapid Add change polishes too.
  useRowsOnCollectionChange({
    replace,
    reload: useCallback(() => void load(), [load]),
    manis: true,
  });

  // "You own a close dupe", or "Similar to 3 you own" (#265): only interesting when this one isn't owned.
  useEffect(() => {
    if (!polish || isOwnedPolish(polish)) return;
    let cancelled = false;
    getPolishDupes(polish.id, { limit: 3 })
      .then((res) => !cancelled && setDupes(res))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [polish]);

  if (error && !polish) {
    return <CenteredState title="Couldn't load" message={error} action={<Button title="Try again" onPress={() => void load()} />} />;
  }
  if (!polish) return <CenteredState loading />;

  const undoable = move && move.said === notice && isUndoable(move.move, polish) ? move : null;
  const shown = resolveShownFinishes(polish);
  const buyPriceLine = formatBuyPriceLine(polish);
  const purchaseLine = formatPurchaseLine(polish);
  const displayHex = resolveDisplayHex(polish);
  const images = [polish.swatchImageUrl, ...(polish.sourceImageUrls ?? [])].filter(
    (url, index, all): url is string => Boolean(url) && all.indexOf(url) === index,
  );

  async function runStatusAction(action: StatusAction) {
    if (!polish) return;
    setBusy("status");
    setActionError(null);
    setNotice(null);
    try {
      const change =
        action.kind === "remove"
          ? await takeOffWishlist(polish.id, (now, details, again) =>
              confirmDestructive(
                `Take ${now.brand} ${now.name} off your wishlist?`,
                `${again ? "It was changed somewhere else just now. " : ""}${removalText(details)}`,
                "Remove",
                "Keep it",
              ),
            )
          : await changeStatus(polish, action.status);
      if (!isMounted() || change.kind === "cancelled") return;
      replace(polish.id, change.polish);
      if (change.kind === "outdated") setActionError(change.message);
      else {
        const said = change.kind === "off" ? change.message : statusNotice(change.polish);
        setNotice(said);
        setMove(change.move && { said, move: change.move });
      }
    } catch (err) {
      if (isMounted()) setActionError(errorMessage(err, "Couldn't update this polish."));
    } finally {
      if (isMounted()) setBusy(null);
    }
  }

  async function undoLastMove({ move: last }: { move: StatusMove }) {
    setBusy("undo-status");
    setActionError(null);
    try {
      const undo = await undoStatus(last);
      if (!isMounted()) return;
      replace(undo.polish.id, undo.polish);
      setMove(null);
      setNotice(undo.kind === "undone" ? undo.message : null);
      if (undo.kind === "refused") setActionError(undo.message);
    } catch (err) {
      if (isMounted()) setActionError(errorMessage(err, "Undo didn't work. Try again in a moment."));
    } finally {
      if (isMounted()) setBusy(null);
    }
  }

  /** Open the Edit details sheet, with the last-used currency as the default for a first price. */
  async function openEdit() {
    if (!polish) return;
    const lastUsed = scope ? (await readCache<string>(scope, LAST_CURRENCY_KEY))?.data : null;
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    setEditErrors(undefined);
    setEditFailure(null);
    const currency = defaultCurrency({ existing: polish.purchaseCurrency, lastUsed, locale });
    setOfferedCurrency(currency);
    setEditForm(initialEditForm(polish, currency));
  }

  /** Optimistic save: show the edit at once, roll back (and reopen the sheet with the draft) on failure. */
  function saveEdit(patch: PolishUpdateRequest, form: PolishEditForm) {
    if (!polish) return;
    const before = polish;
    const save = cacheWriter();
    setBusy("edit");
    setEditForm(null);
    setEditErrors(undefined);
    setEditFailure(null);
    setPolish(applyEditPatch(before, patch));
    setActionError(null);
    setNotice(null);
    const place = placeOf(applyEditPatch(before, patch));
    const replacesPlace = patch.status !== undefined || patch.quantity !== undefined;
    let changedMeanwhile = false;
    changePolish(before.id, (now) => {
      if ((now.status ?? null) === (patch.status ?? before.status ?? null) && isPatchSaved(now, patch)) return { kind: "nothing" };
      // The status and the count chosen here were meant to replace those on screen, or those that an earlier
      // try of this form saved without an answer; not those set elsewhere since.
      const known = [placeOf(before), place, ...unansweredPlaces.current].includes(placeOf(now));
      changedMeanwhile = replacesPlace && !known;
      return changedMeanwhile ? { kind: "nothing" } : { kind: "write", patch, landed: (after) => isPatchSaved(after, patch) };
    })
      .then(({ polish: updated, before: was, wrote }) => {
        if (!changedMeanwhile && patch.purchaseCurrency && scope) void save(scope, LAST_CURRENCY_KEY, patch.purchaseCurrency);
        if (!isMounted()) return;
        if (changedMeanwhile) {
          setPolish(keepShownExtras(updated, before));
          setEditFailure(changedMeanwhileMessage(updated));
          setEditForm(draftFor(form, before, updated));
          return;
        }
        unansweredPlaces.current.clear();
        setPolish(updated.id === before.id ? keepShownExtras(updated, before) : updated);
        const said = patch.status === undefined ? "Details saved." : `Details saved. ${statusNotice(updated)}`;
        setNotice(said);
        // Its Undo is that of the status buttons: it moves the polish back and leaves the other details as saved.
        setMove(patch.status !== undefined && wrote && updated.id === was.id ? { said, move: { before: was, now: updated } } : null);
        // Renaming a private shade resolves it by its new identity, which can be another shade.
        if (updated.id !== before.id) router.replace({ pathname: "/polishes/[id]", params: { id: updated.id } });
      })
      .catch((err: unknown) => {
        if (!isMounted()) return;
        if (replacesPlace && outcomeUnknown(err)) unansweredPlaces.current.add(place);
        setPolish(err instanceof PolishKeepsChangingError ? keepShownExtras(err.current, before) : before);
        if (isShadeIdentityTaken(err)) {
          // The rename collides with another shade: keep the draft and flag the name.
          setEditErrors({ name: SHADE_IDENTITY_TAKEN_MESSAGE });
        } else {
          setEditFailure(errorMessage(err, "Couldn't save your changes."));
        }
        setEditForm(form);
      })
      .finally(() => {
        if (isMounted()) setBusy(null);
      });
  }

  async function markTried(triedAt: string | null) {
    if (!polish) return;
    setBusy("tried");
    setActionError(null);
    try {
      setPolish(keepShownExtras(await updatePolish(polish.id, { triedAt }), polish));
      setNotice(triedAt ? "Marked as tried today." : "Marked as untried.");
    } catch (err) {
      setActionError(errorMessage(err, triedAt ? "Couldn't mark it tried." : "Couldn't mark it untried."));
    } finally {
      setBusy(null);
    }
  }

  async function logTodaysMani() {
    if (!polish) return;
    setBusy("mani");
    setActionError(null);
    try {
      const { logged, isRepeat, undoable } = await logWithOneTap(quickLogRequest(polish, localIsoDate()));
      const stat = logged.wearStats.find((s) => s.shadeId === polish.id);
      replace(polish.id, withWearStat(polish, logged.wearStats));
      setNotice(null);
      setLoggedMani({
        mani: logged,
        undoable,
        text: `${isRepeat ? "Already in today's log" : "Logged today's mani"}${stat ? ` · worn ${stat.wearCount}×` : ""}.`,
      });
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't log the mani."));
    } finally {
      setBusy(null);
    }
  }

  async function undoTodaysMani() {
    if (!loggedMani) return;
    setBusy("undo");
    setActionError(null);
    const result = await undoLog(loggedMani.mani);
    if (!isMounted()) return;
    if (result.kind === "deleted" || result.kind === "gone") {
      const stats = result.kind === "deleted" ? (result.wearStats ?? []) : [];
      setLoggedMani(null);
      setNotice(result.kind === "gone" ? MANI_ALREADY_REMOVED : maniUndoneText(stats.find((s) => s.shadeId === polish?.id), polish?.productCategory));
      await load();
    } else if (result.kind !== "cancelled") {
      setActionError(maniNotUndoneText(result));
      if (result.kind === "changed") setLoggedMani({ ...loggedMani, undoable: false });
    }
    setBusy(null);
  }

  return (
    <>
      <Stack.Screen options={{ title: polish.name }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing(4), gap: theme.spacing(4) }}>
        <View style={{ flexDirection: "row", gap: theme.spacing(4), alignItems: "center" }}>
          <Swatch polish={polish} size={112} />
          <View style={{ flex: 1, gap: theme.spacing(1) }}>
            <AppText variant="small" muted>
              {polish.brand}
            </AppText>
            <AppText variant="heading" accessibilityRole="header">
              {polish.name}
            </AppText>
            {shownCollection(polish) ? (
              <AppText variant="tiny" muted>
                {shownCollection(polish)}
              </AppText>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5), marginTop: theme.spacing(1) }}>
              <Chip label={polish.status ? POLISH_STATUS_LABELS[polish.status] : "Not in your collection"} tone={polish.status === "owned" ? "success" : "default"} />
              {show.polishWear && polish.isUntried && <Chip label="Untried" tone="brand" />}
              {isOwnedPolish(polish) && <Chip label={`${polish.quantity ?? 1} ${(polish.quantity ?? 1) === 1 ? "bottle" : "bottles"}`} />}
            </View>
          </View>
        </View>

        {images.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing(2) }}>
            {images.map((url) => (
              <Swatch key={url} imageUrl={url} hex={displayHex} size={88} />
            ))}
          </ScrollView>
        )}

        {notice && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
            <View style={{ flex: 1 }}>
              <Notice message={notice} testID="notice" />
            </View>
            {undoable && (
              <Button title="Undo" accessibilityLabel={`Undo: ${notice}`} variant="outline" compact loading={busy === "undo-status"} disabled={busy !== null} onPress={() => void undoLastMove(undoable)} />
            )}
          </View>
        )}
        {actionError && <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />}

        {show.polishWear && canLogAsWorn(polish) && (
          <Card>
            {loggedMani ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
                <View style={{ flex: 1 }}>
                  <Notice message={loggedMani.text} testID="mani-logged" />
                </View>
                {loggedMani.undoable && (
                  <Button title="Undo" accessibilityLabel="Undo logging today's mani" variant="outline" compact loading={busy === "undo"} disabled={busy !== null} onPress={() => void undoTodaysMani()} />
                )}
              </View>
            ) : (
              <Button title="Log today's mani" variant="brand" loading={busy === "mani"} disabled={busy !== null} onPress={() => void logTodaysMani()} />
            )}
            {polish.isUntried && (
              <Button title="Mark tried today" variant="outline" loading={busy === "tried"} disabled={busy !== null} onPress={() => void markTried(localIsoDate())} />
            )}
            {/* An undone log leaves the date behind. A polish that was worn was tried. */}
            {polish.triedAt && !polish.wearCount && countsForWear(polish.productCategory) && (
              <Button title="Mark as untried" variant="outline" compact loading={busy === "tried"} disabled={busy !== null} onPress={() => void markTried(null)} />
            )}
            <AppText variant="small" muted testID="wear-stats">
              {wearLine(polish)}
            </AppText>
            <Button
              title="Log a mani with this…"
              variant="outline"
              compact
              onPress={() => router.navigate({ pathname: "/manis", params: { log: polish.id } })}
            />
          </Card>
        )}

        {show.polishWear && polish.status && (canLogAsWorn(polish) || Boolean(polish.wearCount)) && <WearHistory shadeId={polish.id} wearCount={polish.wearCount ?? 0} />}

        {show.polishNailPhoto && <NailPhotoSection polish={polish} />}

        <PlaceLine
          polish={polish}
          onMoved={(storagePlace) => {
            setPolish((now) => (now ? { ...now, storagePlace } : now));
            // Its `updatedAt` moved on too, and other changes here are made from it.
            void load();
          }}
        />

        <Card>
          <AppText variant="label" muted>
            {polish.status ? "Status" : "Add it"}
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(2) }}>
            {statusActionsFor(polish.status).map((action) => (
              <Button
                key={action.kind === "status" ? action.status : "remove"}
                title={action.label}
                variant={action.kind === "remove" ? "outline" : polish.status ? "outline" : "primary"}
                compact
                disabled={busy !== null}
                loading={busy === "status"}
                onPress={() => void runStatusAction(action)}
              />
            ))}
          </View>
        </Card>

        {polish.status && (
          <Card testID="my-details">
            <AppText variant="label" muted>
              My details
            </AppText>
            {polish.rating ? (
              <AppText accessibilityLabel={`Rated ${polish.rating} out of 5`}>
                {"★".repeat(polish.rating)}
                {"☆".repeat(Math.max(0, 5 - polish.rating))}
              </AppText>
            ) : null}
            {purchaseLine ? <AppText variant="small">{purchaseLine}</AppText> : null}
            {polish.notes ? <AppText variant="small">{polish.notes}</AppText> : null}
            {!polish.rating && !purchaseLine && !polish.notes && (
              <AppText variant="small" muted>
                No rating, notes or purchase details yet.
              </AppText>
            )}
            <Button title="Edit details" variant="outline" compact disabled={busy !== null} onPress={() => void openEdit()} testID="edit-details" />
          </Card>
        )}

        {dupes && dupes.dupeCount > 0 && !isOwnedPolish(polish) && (
          <Card testID="polish-dupes" style={splitDupes(dupes).stopping.length > 0 ? { borderColor: theme.colors.warning } : undefined}>
            <AppText style={{ fontWeight: "600" }}>{dupesTitle(dupes)}</AppText>
            <DupeList dupes={dupes.dupes} />
          </Card>
        )}

        <GoesWith polish={polish} />

        {show.polishLooks && canBeInLook(polish) && (
          <Button title="Looks with this polish" variant="outline" onPress={() => router.push({ pathname: "/looks", params: { with: polish.id } })} testID="polish-looks" />
        )}

        <Card>
          <AppText variant="label" muted>
            Finishes
          </AppText>
          {shown.finishes.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing(1.5) }}>
              {shown.finishes.map((finish) => (
                <Chip key={finish} label={finishLabel(finish)} />
              ))}
            </View>
          ) : (
            <AppText variant="small" muted>
              No finish recorded.
            </AppText>
          )}
          {shown.guessed && (
            <AppText variant="tiny" muted>
              Guessed from the photo
            </AppText>
          )}
          <AppText variant="label" muted>
            Color
          </AppText>
          {knownColors(polish).map(({ hex, source }) => (
            <HexRow key={source} hex={hex} source={source} />
          ))}
          {thermal.mark(polish) && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
              {thermal.both(polish) && <ColorDot hex={displayHex} extraColors={polish.extraColors} size={28} />}
              <AppText variant="small" style={{ flex: 1 }} testID="thermal-colors">
                {[thermal.mark(polish), thermal.both(polish)].filter(Boolean).join(". ")}
              </AppText>
            </View>
          )}
          {knownColors(polish).length === 0 && (
            <AppText variant="small" muted>
              No color recorded.
            </AppText>
          )}
        </Card>

        {Boolean(polish.buyUrl) && (
          <View style={{ alignItems: "center", gap: theme.spacing(0.5) }}>
            <Button title={`Buy from ${polish.brand}`} variant="ghost" onPress={() => void Linking.openURL(polish.buyUrl as string)} />
            {buyPriceLine ? (
              <AppText variant="small" muted>
                Brand price {buyPriceLine}
              </AppText>
            ) : null}
          </View>
        )}
      </ScrollView>
      {editForm && <EditDetailsSheet visible polish={polish} initialForm={editForm} offeredCurrency={offeredCurrency} initialErrors={editErrors} failure={editFailure} onClose={() => setEditForm(null)} onSave={saveEdit} />}
    </>
  );
}

/** Where the polish is, and with how many bottles: one that comes back has one, whatever count it kept. */
function statusNotice(polish: Polish): string {
  const bottles = heldBottles(polish);
  const withBottles = bottles > 0 ? `, ${bottlesText(bottles)}` : "";
  switch (polish.status) {
    case "owned":
      return `In your collection${withBottles}.`;
    case "wishlist":
      return "On your wishlist.";
    case "destash":
      return `Marked for destash${withBottles}.`;
    case "archived":
      return "Archived.";
    default:
      return "Not in your collection.";
  }
}

/** "Dark blue, from the brand": the color in words and where it comes from, as on the web. */
function HexRow({ source, hex }: { source: ColorSource; hex: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
      <ColorDot hex={hex} size={18} />
      <AppText variant="small" style={{ flex: 1 }}>
        {colorTitle(hex)}, {COLOR_SOURCE_WORDS[source].text}
      </AppText>
      <AppText variant="small" muted selectable style={{ fontVariant: ["tabular-nums"] }}>
        {hex.toUpperCase()}
      </AppText>
    </View>
  );
}
