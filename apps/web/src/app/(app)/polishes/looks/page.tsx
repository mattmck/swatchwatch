"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Shuffle } from "lucide-react";
import type { LookShareStatus, ManicureLook, ManicurePolishRole, Polish } from "swatchwatch-shared";
import {
  PILE_MIN,
  TREND_MAX_DISTANCE,
  bestContrastPair,
  lookFillQueries,
  needsPair,
  noPairText,
  pileLeftOver,
  pileOf,
  trendLookTemplates,
} from "swatchwatch-shared";
import { toast } from "sonner";
import { BrandSpinner } from "@/components/brand-spinner";
import { ErrorState } from "@/components/error-state";
import { ManiLogForm } from "@/components/mani-log-form";
import { addColorHref, NoColorNote } from "@/components/no-color-note";
import { Button } from "@/components/ui/button";
import { ViewSwitch } from "@/components/view-switch";
import { getCurrentUserId, getPolishDupes, listAllPolishes, listLookShares } from "@/lib/api";
import { changeWithUndo, notWrittenMessage, PolishChangedError } from "@/lib/fresh-row";
import { onPolishChanged } from "@/lib/polish-changes";
import { showStatusToast } from "@/components/status-toast";
import { readStoredSkinTone, writeStoredSkinTone } from "@/lib/looks-skin-tone";
import { AddGuardDialog } from "@/components/add-guard-dialog";
import { useConfirm } from "@/components/confirm-dialog";
import { useAddGuard } from "@/hooks/use-add-guard";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { shadeGuardKey, wishlistInsteadUpdate } from "@/lib/add-guard";
import { copyText } from "@/lib/clipboard";
import { lookShareText, skinToneBackdropFor, type ShoppingItem } from "@/lib/looks-detail";
import { isOwnedPolish } from "@/lib/inventory-status";
import {
  DEFAULT_VIBE,
  LOOK_COUNT,
  LOOK_MOOD_LABELS,
  LOOK_OCCASION_LABELS,
  isEstimatedStep,
  fillLooks,
  recommendLooks,
  type Look,
  type LookTemplate,
  type Vibe,
} from "@/lib/looks";
import { toSavedLook, type SavedLook } from "@/lib/looks-saved";
import { copiedShoppingList, lookShareTitle } from "@/lib/look-share";
import { applyLookSwaps, wearEntries, withLookSwap } from "@/lib/looks-swaps";
import {
  buildLooksPageQuery,
  buildLooksQueryString,
  lookColorLabHref,
  lookShareUrl,
  looksWithPolishHref,
  parseLooksPlace,
  parseLooksState,
  trendShareUrl,
  type LooksPlace,
  type LooksState,
} from "@/lib/looks-url";
import { toLocalIsoDate } from "@/lib/mani-log";
import { hasNoColor } from "@/lib/no-color";
import {
  trackLooksColorLabOpened,
  trackLooksGenerated,
  trackLooksWearClicked,
  type LooksSurface,
  type LooksTrigger,
} from "@/lib/metrics-events";
import { useFeatureFlagsState } from "@/lib/use-feature-flags";
import { useUserFeatures } from "@/lib/use-user-features";
import { LookCard } from "./look-card";
import { LookDrawer } from "./look-drawer";
import { LookShareDialog, type LookShareTarget } from "./look-share-dialog";
import { Notice, TryAgainButton } from "./notice";
import { PilePair } from "./pile-pair";
import { PilePickDialog } from "./pile-pick-dialog";
import { ChangePileLink, PileStrip } from "./pile-strip";
import { ReplaceLookDialog, type ReplaceRequest } from "./replace-look-dialog";
import { SavedLookDialog } from "./saved-look-dialog";
import { SavedLooks } from "./saved-looks";
import { ShoppingListDialog, shoppingRow } from "./shopping-list-dialog";
import { useLookFill } from "./use-look-fill";
import { TrendingSets } from "./trending-sets";
import { useIncludedPolish } from "./use-included-polish";
import { useSavedLooks, type SaveLookOptions } from "./use-saved-looks";
import { useTrendSets } from "./use-trend-sets";
import { VibeSelector } from "./vibe-selector";

export default function LooksPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Mixing your looks…" />}>
      <LooksPageContent />
    </Suspense>
  );
}

/** A look being worn: the mani form's entries to start with, and what the mani keeps of the look (a pile's pair is none). */
interface Wear {
  entries: { shadeId: string; role: ManicurePolishRole }[];
  look?: ManicureLook;
}

const VIEW_INTROS: Record<LooksPlace["view"], string> = {
  vibe: "Pick a vibe. See three looks built around the polishes you own.",
  trending: "Colors for the season, the holidays and what is new, in looks built around the polishes you own.",
  saved: "The looks you kept, to wear, share or finish.",
};

const shareTargetOf = (look: SavedLook): LookShareTarget => ({ lookKey: look.id, name: look.name, shareTitle: lookShareTitle(look) });

/** What a full account was asked to take: the look, and whether its share dialog comes next. */
interface FullAccount extends ReplaceRequest {
  thenShare: boolean;
}

/** What the recommender is asked for: the chosen vibe, or a trend set's colors. */
interface LooksAsk {
  /** Names the request: a swap announcement and the telemetry belong to it. */
  key: string;
  vibe: Vibe;
  seed: number;
  toppers: boolean;
  /** The set's own looks; the built-in ones when omitted. */
  templates?: readonly LookTemplate[];
  /** The polish every look must have. */
  include?: Polish;
  /** The only polishes to use, instead of everything owned: a pile. */
  from?: readonly Polish[];
  /** Ids every look is built around, with the rest of the collection to fill it in. */
  pile?: ReadonlySet<string>;
}

/** The user's owned polishes. A failed request is `error`, never an empty collection. */
function useOwnedPolishes() {
  const { tick, retry } = useOnlineRetry();
  const [result, setResult] = useState<{ tick: number; rows: Polish[] | null }>({ tick: -1, rows: null });
  const loaded = result.rows !== null;
  useEffect(() => {
    // Coming back online reloads only a collection that is missing.
    if (loaded) return;
    let cancelled = false;
    listAllPolishes({ status: ["owned"], sortBy: "createdAt", sortOrder: "desc" }).then(
      (rows) => !cancelled && setResult({ tick, rows: rows.filter(isOwnedPolish) }),
      () => !cancelled && setResult({ tick, rows: null })
    );
    return () => {
      cancelled = true;
    };
  }, [tick, loaded]);
  const status: "loading" | "ready" | "error" = loaded ? "ready" : result.tick === tick ? "error" : "loading";
  return { owned: result.rows, status, retry };
}

/** The user's polishes marked Destash, once `wanted`; null until the answer, and when there is none. */
function useDestash(wanted: boolean): Polish[] | null {
  const [rows, setRows] = useState<Polish[] | null>(null);
  const isMissing = wanted && rows === null;
  useEffect(() => {
    if (!isMissing) return;
    let cancelled = false;
    listAllPolishes({ status: ["destash"] }).then(
      (destash) => !cancelled && setRows(destash),
      () => undefined
    );
    return () => {
      cancelled = true;
    };
  }, [isMissing]);
  return rows;
}

/**
 * Looks (`docs/looks-experience-plan.md`): pick a vibe, see three complete looks built from the
 * polishes you own, with the gaps you could buy. "Trending now" (#999) builds them for a dated palette
 * instead of a vibe. The vibe, Shuffle seed, swaps and what is open live in the URL (`lib/looks-url.ts`); recommendations are computed client-side (`lib/looks.ts`),
 * first from the owned list, then again for the same looks once catalog rows for the gaps arrive.
 */
function LooksPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const { state, place } = useMemo(() => {
    const params = new URLSearchParams(queryString);
    return { state: parseLooksState(params), place: parseLooksPlace(params) };
  }, [queryString]);
  const stateKey = buildLooksQueryString(state);
  // The page's own URL (path + canonical query) for detail links' `returnTo`; derived from state, not `window`, so SSR and hydration agree.
  const pageQuery = buildLooksPageQuery(state, place);
  const looksReturnTo = pageQuery ? `/polishes/looks?${pageQuery}` : "/polishes/looks";

  const { owned, status: ownedStatus, retry: retryOwned } = useOwnedPolishes();
  const ownedById = useMemo(() => (owned ? new Map(owned.map((p) => [p.id, p])) : null), [owned]);
  const included = useIncludedPolish(state.withPolish, ownedById);
  const { polish: include } = included;
  const [picking, setPicking] = useState(false);
  const saved = useSavedLooks();
  // Live share links by saved-look key; null until they are loaded or when SHAREABLE_LOOKS_ENABLED is off.
  const [shares, setShares] = useState<ReadonlyMap<string, LookShareStatus> | null>(null);
  const [shareTarget, setShareTarget] = useState<LookShareTarget | null>(null);
  const [fullAccount, setFullAccount] = useState<FullAccount | null>(null);
  const [sharesFailed, setSharesFailed] = useState(false);
  const { flags: { shareableLooks }, loaded: flagsLoaded } = useFeatureFlagsState();
  /** The share route answered that the feature is off, whatever the flags said. */
  const [sharesDisabled, setSharesDisabled] = useState(false);
  const sharingOff = sharesDisabled || (flagsLoaded && !shareableLooks);
  // Offered while the links load and when they can't be: the dialog says so, with a way to try again.
  const canShareLink = !sharingOff && (shareableLooks || shares !== null || sharesFailed);
  /** Goes up to load the share links again. */
  const [sharesAsked, setSharesAsked] = useState(0);
  /** Goes up with every link changed here: a list asked for before it is out of date. */
  const shareChanges = useRef(0);
  // "Wear this" writes to the mani log, so it goes when that feature does (#969).
  const { maniLog, trendingLooks } = useUserFeatures();
  // A link to the tab while its feature is off opens the first tab.
  const view = place.view === "trending" && !trendingLooks ? "vibe" : place.view;
  // The pile, like the one polish of a link, belongs to For your vibe; the other tabs leave it in the address.
  const fromPile = view === "vibe" && state.pile.length > 0;
  // Asked for only when a pile names something that is not owned: is it the user's own, marked Destash?
  const destash = useDestash(fromPile && ownedById !== null && state.pile.some((id) => !ownedById.has(id)));
  const pile = useMemo(() => {
    if (!fromPile || !ownedById) return null;
    const found = pileOf(state.pile, new Map([...(destash ?? []).map((polish) => [polish.id, polish] as const), ...ownedById]));
    // Not known: nothing is said about them, or "isn't one you own" could be wrong.
    return destash ? found : { ...found, notOwned: 0 };
  }, [destash, fromPile, ownedById, state.pile]);
  const pileById = useMemo(() => (pile ? new Map(pile.polishes.map((p) => [p.id, p])) : null), [pile]);
  const pileIds = useMemo(() => new Set(pileById?.keys()), [pileById]);
  const trends = useTrendSets(view === "trending");
  const wantedTrend = trends.sets.find((set) => set.id === place.trendId);
  // A link to a set computed from new arrivals waits for them; one that has passed opens the first set.
  const openTrend = wantedTrend ?? (place.trendId && trends.status === "loading" ? null : trends.sets[0]) ?? null;
  const [shoppingId, setShoppingId] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  // Keys the remembered skin tone per user; null (lookup failed) falls back to one shared key.
  const userIdRef = useRef<string | null>(null);
  /** Polishes changed here or by the message's Undo, as they are now; the looks keep them as they were loaded. */
  const [changed, setChanged] = useState<ReadonlyMap<string, Polish>>(() => new Map());
  const keepChanged = useCallback((now: Polish) => setChanged((current) => new Map(current).set(now.id, now)), []);
  useEffect(() => onPolishChanged(keepChanged), [keepChanged]);
  const { guardAdd, active: activeGuard, choose: chooseGuard, isChecking: isGuardChecking } = useAddGuard();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [wishlistBusy, setWishlistBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [wear, setWear] = useState<Wear | null>(null);
  const [todayIso] = useState(() => toLocalIsoDate(new Date()));
  /** The last swap, said once to a screen reader; tied to the looks it was made in. */
  const [swapSaid, setSwapSaid] = useState<{ key: string; text: string } | null>(null);
  // The trigger of the last explicit change, tied to the URL state it produced, so Back/Forward
  // (which change the URL without `setState`) are never reported as a shuffle.
  const triggerRef = useRef<{ stateKey: string; trigger: LooksTrigger } | null>(null);
  const trackedKeyRef = useRef<string | null>(null);
  // Saves and removals under way, so a second tap does nothing.
  const savingIds = useRef(new Set<string>());
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (sharingOff) return;
    let cancelled = false;
    const asked = shareChanges.current;
    const outOfDate = () => {
      if (shareChanges.current === asked) return false;
      setSharesAsked((n) => n + 1);
      return true;
    };
    listLookShares()
      .then((list) => {
        if (cancelled) return;
        if (!list) {
          setSharesDisabled(true);
          setShareTarget(null);
          return;
        }
        if (outOfDate()) return;
        setShares(new Map(list.shares.map((s) => [s.lookKey, s])));
        setSharesFailed(false);
      })
      .catch(() => {
        if (!cancelled && !outOfDate()) setSharesFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sharingOff, sharesAsked]);

  // Remember the skin tone per user: apply the saved choice when the URL doesn't carry one.
  useEffect(() => {
    let cancelled = false;
    getCurrentUserId()
      .catch(() => null)
      .then((id) => {
        if (cancelled) return;
        userIdRef.current = id === null ? null : String(id);
        const params = new URLSearchParams(window.location.search);
        const current = parseLooksState(params);
        if (current.vibe.skinTone) return;
        const stored = readStoredSkinTone(userIdRef.current);
        if (!stored) return;
        const qs = buildLooksPageQuery({ ...current, vibe: { ...current.vibe, skinTone: stored } }, parseLooksPlace(params));
        router.replace(`${window.location.pathname}?${qs}`, { scroll: false });
      });
    return () => {
      cancelled = true;
    };
    // Once per page load: later changes go through changeVibe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * The state asked for last. The address follows a moment after a change is pushed, and `state` with it, so the next
   * change is made from this: two bottles taken out quickly are both out.
   */
  const askedState = useRef(state);
  const [navigating, startNavigating] = useTransition();
  useEffect(() => {
    if (!navigating) askedState.current = state;
  }, [navigating, state]);

  /** A new vibe, pile or Shuffle: other looks, so the swaps made in these ones end. The tab stays. */
  const setState = useCallback(
    (change: Partial<LooksState>, trigger: LooksTrigger) => {
      const next = { ...askedState.current, ...change };
      const nextKey = buildLooksQueryString(next);
      // Asked for already, e.g. by a double tap: no second step in the history.
      if (nextKey === buildLooksQueryString(askedState.current)) return;
      askedState.current = next;
      const qs = buildLooksPageQuery(next, { ...place, swaps: [] });
      triggerRef.current = { stateKey: nextKey, trigger };
      startNavigating(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [pathname, place, router]
  );

  /** What is open or swapped: replaces the URL, so Back still leaves the page. */
  const setPlace = useCallback(
    (next: Partial<LooksPlace>) => {
      const qs = buildLooksPageQuery(askedState.current, { ...place, ...next });
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, place, router]
  );

  const ask = useMemo((): LooksAsk | null => {
    // The Saved tab shows no recommendation, so nothing is looked up for one.
    if (view === "saved") return null;
    if (fromPile) {
      if (!pile || pile.polishes.length < PILE_MIN) return null;
      // Everything is owned already, so the catalog has nothing to fill.
      const vibe = { ...state.vibe, ownedOnly: true };
      return { key: stateKey, vibe, seed: state.seed, toppers: state.toppers, ...(state.rest ? { pile: pileIds } : { from: pile.polishes }) };
    }
    if (view === "vibe") {
      // Without the polish the looks would be other ones: wait for it, or say that it is not there.
      if (included.status === "loading" || included.status === "error") return null;
      return { key: stateKey, vibe: state.vibe, seed: state.seed, toppers: state.toppers, ...(include ? { include } : {}) };
    }
    if (!openTrend) return null;
    // Owned only, Include toppers and the skin tone are about the user, so they hold for a set too.
    const { ownedOnly, skinTone } = state.vibe;
    return {
      key: `trend:${openTrend.id}|${ownedOnly}|${state.toppers}`,
      vibe: { ...DEFAULT_VIBE, ...openTrend.vibe, ownedOnly, ...(skinTone ? { skinTone } : {}) },
      seed: 1,
      toppers: state.toppers,
      templates: trendLookTemplates(openTrend),
    };
  }, [view, openTrend, state, stateKey, included.status, include, fromPile, pile, pileIds]);

  // Pass 1: owned polishes only. Its gaps decide which catalog rows to fetch.
  const ownedResult = useMemo(
    () =>
      owned && ask
        ? recommendLooks({
            polishes: ask.from ?? owned,
            vibe: ask.vibe,
            seed: ask.seed,
            includeToppers: ask.toppers,
            templates: ask.templates,
            include: ask.include,
            pile: ask.pile,
          })
        : null,
    [owned, ask]
  );
  const ownedOnly = ask?.vibe.ownedOnly ?? false;
  // A set promises its colors, so each is asked for by itself, no further away than it may be.
  const maxDistance = ask?.templates ? TREND_MAX_DISTANCE : undefined;
  const gapQueries = useMemo(
    () => (ownedResult && !ownedOnly ? lookFillQueries(ownedResult.looks, { maxDistance }) : []),
    [ownedResult, ownedOnly, maxDistance]
  );

  // The open drawer's look also asks for polishes near its owned steps, to offer substitutes. They feed
  // only the drawer, never `recommendLooks`, so opening it can't change the looks. The colors asked for
  // are the template's, so a swap does not change them.
  const drawerQueries = useMemo(() => {
    const open = drawerId && ownedResult?.looks.find((l) => l.templateId === drawerId);
    return open && !ownedOnly ? lookFillQueries([open], { includeOwned: true, maxDistance }) : [];
  }, [drawerId, ownedResult, ownedOnly, maxDistance]);

  const { read: readFill, retry: retryFill } = useLookFill(useMemo(() => [...gapQueries, ...drawerQueries], [gapQueries, drawerQueries]));
  const gaps = useMemo(() => readFill(gapQueries), [readFill, gapQueries]);
  const substitutes = useMemo(() => readFill(drawerQueries), [readFill, drawerQueries]);

  // Pass 2: the same looks, with catalog rows for the gaps.
  const result = useMemo(() => {
    if (!owned || !ownedResult || !ask) return null;
    const { vibe, seed, toppers, templates, include } = ask;
    return fillLooks(ownedResult, { polishes: owned, catalog: gaps.rows, vibe, seed, includeToppers: toppers, templates, include });
  }, [owned, ownedResult, gaps.rows, ask]);

  const looks = useMemo(
    () => {
      // A swap in the address cannot bring in a polish from outside the pile.
      const allowed = ask?.from ? pileById : ownedById;
      return result && allowed ? applyLookSwaps(result.looks, place.swaps, allowed) : [];
    },
    [result, ask, place.swaps, ownedById, pileById]
  );
  const drawerLook = looks.find((l) => l.templateId === drawerId) ?? null;
  const openLook = saved.looks.find((l) => l.id === place.openLook) ?? null;

  useEffect(() => {
    if (!result || !ask || !gaps.settled || trackedKeyRef.current === ask.key) return;
    trackedKeyRef.current = ask.key;
    const explicit = triggerRef.current?.stateKey === ask.key ? triggerRef.current : null;
    if (explicit) triggerRef.current = null;
    trackLooksGenerated({
      vibe: ask.vibe,
      looks: result.looks,
      shortfall: result.shortfall,
      ownedCount: result.ownedCount,
      trigger: ask.templates ? "trend" : (explicit?.trigger ?? (fromPile ? "pile" : "vibe")),
      includeToppers: ask.toppers,
    });
  }, [result, gaps.settled, ask, fromPile]);

  const { vibe, seed, toppers, withPolish } = state;

  function changeVibe(next: Vibe) {
    if (next.skinTone !== vibe.skinTone) writeStoredSkinTone(userIdRef.current, next.skinTone ?? null);
    setState({ vibe: next }, "vibe");
  }

  function changeToppers(next: boolean) {
    setState({ toppers: next }, "vibe");
  }

  function colorSearchOpened(look: Pick<Look, "templateId" | "ownedSteps" | "missingSteps">, surface: LooksSurface, position: number) {
    trackLooksColorLabOpened({ look, surface, position });
  }

  function shuffle() {
    // A fresh seed per click; 1 is the default (omitted from the URL), so stay above it.
    const next = 2 + Math.floor(Math.random() * 1_000_000);
    setState({ seed: next === seed ? next + 1 : next }, "shuffle");
  }

  function swap(look: Look, stepIndex: number, polish: Polish) {
    const recommended = result?.looks.find((l) => l.templateId === look.templateId);
    if (!recommended) return;
    setPlace({ swaps: withLookSwap(place.swaps, recommended, stepIndex, polish) });
    setSwapSaid({ key: ask?.key ?? "", text: `${look.name}, ${look.steps[stepIndex].label}: now ${polish.name}.` });
  }

  /** Another pile, as a step of its own in the history: Back has the one before. */
  function changePile(ids: readonly string[]) {
    // The last button of the strip goes with it.
    if (ids.length === 0) contentRef.current?.focus({ preventScroll: true });
    setState({ pile: ids }, "pile");
  }

  /** From the pile asked for last, without what was left out of it on screen. */
  function takeOutOfPile(id: string) {
    changePile(askedState.current.pile.filter((other) => other !== id && pileIds.has(other)));
  }

  /** Try again, with the focus on the content: the button goes away with its message. */
  function tryAgain(retry: () => void) {
    contentRef.current?.focus({ preventScroll: true });
    retry();
  }

  /** ♡ a catalog step from a shopping list, through the add guard (owned near-dupes first). */
  function wishlistItem(item: ShoppingItem) {
    const row = shoppingRow(item, changed);
    if (!row) return;
    const busy = (on: boolean) =>
      setWishlistBusy((current) => {
        const next = new Set(current);
        if (on) next.add(row.id);
        else next.delete(row.id);
        return next;
      });
    void guardAdd({
      guardKey: shadeGuardKey(row.id),
      shadeLabel: `${row.brand} ${row.name}`,
      status: row.status,
      intent: "wishlist",
      surface: "looks",
      loadDupes: () => getPolishDupes(row.id),
      proceed: async () => {
        busy(true);
        try {
          const change = await changeWithUndo(row, () => ({ method: "update", body: wishlistInsteadUpdate() }));
          keepChanged(change.polish);
          showStatusToast({ ...change, source: "quick-action" });
        } catch (error) {
          if (error instanceof PolishChangedError) {
            keepChanged(error.current);
            const { title, description } = notWrittenMessage(error);
            toast(title, { description });
            return;
          }
          toast.error("Couldn't add to your wishlist", { description: "Check your connection and try again." });
        } finally {
          busy(false);
        }
      },
    });
  }

  async function copyLook(look: Look) {
    if (!ask) return;
    // The link carries the vibe + seed, or the trend set: the recipient sees it built from their own collection.
    const { origin, pathname: path } = window.location;
    const url = view === "trending" && openTrend ? trendShareUrl(origin, path, openTrend.id) : lookShareUrl(origin, path, state);
    const ok = await copyText(lookShareText(look, ask.vibe, url));
    if (ok) toast.success("Look copied", { description: "Paste it into a message to share it." });
    else toast.error("Couldn't copy", { description: "Your browser blocked clipboard access." });
  }

  async function copyShoppingList(look: Pick<Look, "templateId" | "steps">) {
    const ok = await copyText(copiedShoppingList(look));
    if (ok) toast.success("Shopping list copied");
    else toast.error("Couldn't copy", { description: "Your browser blocked clipboard access." });
  }

  function wearLook(look: Look, position: number) {
    const swapped = place.swaps.some((s) => s.templateId === look.templateId);
    trackLooksWearClicked({ look, position, swapped });
    const entry = savedCopy(look);
    setWear({ entries: wearEntries(look), look: { key: entry.id, name: entry.name } });
  }

  /** Save to the account and say what happened. A full account asks which look makes room. */
  async function saveLook(entry: SavedLook, thenShare = false, options?: SaveLookOptions) {
    if (savingIds.current.has(entry.id)) return;
    savingIds.current.add(entry.id);
    const outcome = await saved.save(entry, options);
    savingIds.current.delete(entry.id);
    if (outcome.kind === "full") {
      setFullAccount({ look: entry, options: outcome.options, thenShare });
      return;
    }
    if (outcome.kind === "failed" && options?.replace) {
      // The question stays open, so the choice can be sent again.
      toast.error("Couldn't save this look", { description: "Check your connection and try again." });
      return;
    }
    setFullAccount(null);
    if (outcome.kind === "saved") {
      // The API may not have needed the replacement, and then its link still works: ask, don't assume.
      if (options?.replace) setSharesAsked((n) => n + 1);
      if (thenShare) setShareTarget(shareTargetOf(outcome.look));
      else toast.success(`Saved ${entry.name}`);
    } else if (outcome.kind === "device" && !thenShare) {
      toast.success(`Saved ${entry.name} on this device`, { description: "It will sync to your account next time." });
    } else if (thenShare) {
      toast.error("Couldn't save this look to your account", { description: "A look needs to be saved before it can be shared." });
    } else {
      toast.error("Couldn't save this look", { description: "Try again in a moment." });
    }
  }

  /** The look as it is saved, with the name it has there, or as it would be. */
  function savedCopy(look: Look): SavedLook {
    const entry = toSavedLook(look, ask?.vibe ?? vibe, new Date());
    return saved.looks.find((l) => l.id === entry.id) ?? entry;
  }

  async function renameLook(look: SavedLook, name: string): Promise<boolean> {
    const result = await saved.rename(look, name);
    if (result.kind === "renamed") toast.success(`Now called ${name}`);
    else if (result.kind === "waiting") toast(`Now called ${name}, on this device`, { description: "Your account couldn't be reached. The name is sent again the next time you open Looks." });
    else toast.error("Couldn't rename this look", { description: result.message });
    return result.kind !== "failed";
  }

  /** The mani is in the log, or may be: a saved look says when it was worn. */
  function worn() {
    if (wear?.look && saved.ids.has(wear.look.key)) saved.retry();
  }

  async function removeLook(look: SavedLook): Promise<boolean> {
    // Removing the look ends its link, so ask, also while nobody knows whether it has one.
    const linksUnknown = !sharingOff && (shares === null || sharesFailed);
    const linkWarning = shares?.has(look.id)
      ? "Its share link will stop working."
      : linksUnknown
        ? "If it has a share link, that link will stop working."
        : null;
    if (
      linkWarning &&
      !(await confirm({
        title: `Remove ${look.name}?`,
        description: linkWarning,
        confirmLabel: "Remove look",
        destructive: true,
      }))
    ) {
      return false;
    }
    if (savingIds.current.has(look.id)) return false;
    savingIds.current.add(look.id);
    const removed = await saved.remove(look.id);
    savingIds.current.delete(look.id);
    if (!removed) {
      toast.error("Couldn't remove this look", { description: "Check your connection and try again." });
      return false;
    }
    // Deleting the saved look deletes its share link on the server.
    forgetShare(look.id);
    toast.success(`Removed ${look.name}`, { action: { label: "Undo", onClick: () => void saveLook(look) } });
    return true;
  }

  function toggleSave(look: Look) {
    const entry = savedCopy(look);
    if (saved.ids.has(entry.id)) void removeLook(entry);
    else void saveLook(entry);
  }

  /** Open the Share link dialog. The link needs the account's copy, so a look not there yet is saved first. */
  function shareLook(entry: SavedLook) {
    const inAccount = saved.ids.has(entry.id) && !saved.pendingIds.has(entry.id);
    if (inAccount) setShareTarget(shareTargetOf(entry));
    else void saveLook(entry, true);
  }

  function shareChanged(status: LookShareStatus) {
    shareChanges.current += 1;
    setShares((current) => {
      const next = new Map(current ?? []);
      if (status.enabled) next.set(status.lookKey, status);
      else next.delete(status.lookKey);
      return next;
    });
  }

  function forgetShare(lookKey: string) {
    shareChanges.current += 1;
    setShares((current) => current && new Map([...current].filter(([key]) => key !== lookKey)));
  }

  function wearSaved(look: SavedLook, position: number) {
    if (!ownedById) {
      if (ownedStatus === "loading") toast.info("Still loading your collection");
      else toast.error("Couldn't load your collection", { action: { label: "Try again", onClick: retryOwned } });
      return;
    }
    // Owned today, whether or not it was when the look was saved.
    const steps = look.steps.filter((s) => s.shadeId && ownedById.has(s.shadeId));
    if (steps.length === 0) {
      toast.info("You don't own any polish in this look", { description: "Open it to see what to add." });
      return;
    }
    trackLooksWearClicked({
      look: { templateId: look.templateId, ownedSteps: steps.length, missingSteps: look.steps.length - steps.length },
      position,
      swapped: false,
      surface: "saved",
    });
    setWear({
      look: { key: look.id, name: look.name },
      entries: wearEntries({
        steps: steps.map((s) => ({ role: s.role, label: s.label, hex: s.hex, targetHex: s.hex, polish: ownedById.get(s.shadeId!)!, source: "owned", distance: null, alternatives: [] })),
      }),
    });
  }

  const ownedCount = result?.ownedCount ?? 0;
  const vibeSummary = `${LOOK_OCCASION_LABELS[vibe.occasion]} · ${LOOK_MOOD_LABELS[vibe.mood]}`;
  const settled = result !== null && gaps.settled;
  // What a failed catalog request leaves in these looks, if anything.
  const failedFill = !(settled && gaps.failed)
    ? null
    : looks.some((look) => look.steps.some((step) => !step.polish))
      ? "Couldn't load polishes to add, so some steps show only a color."
      : looks.some((look) => look.steps.some(isEstimatedStep))
        ? "Couldn't check the catalog for a closer match to the polishes marked Estimated color."
        : null;
  const lookPolishes = looks.flatMap((look) => look.steps).flatMap((step) => step.polish ?? []);
  // A small pile may make no look, or only looks of one color: then the two that go together best are the answer.
  const openQuestion = pile !== null && result !== null && needsPair(looks);
  const pair = openQuestion ? bestContrastPair(pile.polishes) : null;
  const shownFromPile = [...lookPolishes, ...(pair?.polishes ?? [])];
  const leftOver =
    pile && result
      ? // With nothing on screen there is no "these" to be missing from.
        pileLeftOver(pile.polishes, shownFromPile).filter(({ kind }) => shownFromPile.length > 0 || kind === "no-color" || kind === "not-a-color")
      : [];
  const pairSaid = pair ? `${pair.polishes[0].name} and ${pair.polishes[1].name} contrast best.` : "";
  const plural = `${looks.length} look${looks.length === 1 ? "" : "s"}`;
  const looksSaid =
    !settled || looks.length === 0
      ? pairSaid
      : view === "trending"
        ? `${openTrend?.title}: ${plural}.`
        : `${pairSaid} ${plural}: ${looks.map((l) => l.name).join(", ")}.`.trim();
  // One polish can be in several looks of a set: each counts once.
  const allPolishes = new Map(looks.flatMap((look) => look.steps).map((step) => [step.polish?.id ?? step.targetHex, step.source]));
  const ownedInLooks = [...allPolishes.values()].filter((source) => source === "owned").length;
  const list = {
    returnTo: looksReturnTo,
    changed,
    isPending: (shadeId: string) => wishlistBusy.has(shadeId) || isGuardChecking(shadeGuardKey(shadeId)),
    onWishlist: wishlistItem,
  };

  // Fewer looks than there could be: a vibe always has three, a set as many as were composed for it.
  const possible = ask?.templates?.length ?? LOOK_COUNT;
  const anyPolishButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => setState({ withPolish: null }, "vibe")}>
      Show looks with any polish
    </Button>
  );
  /** What "Looks with this polish" is showing, or why it cannot. */
  const includeNotice =
    view !== "vibe" || !withPolish ? null : included.status === "gone" ? (
      <Notice actions={anyPolishButton}>The polish in your link isn&apos;t here, so these are looks with any polish.</Notice>
    ) : included.status === "error" ? (
      <Notice
        alert
        actions={
          <>
            <TryAgainButton onClick={() => tryAgain(included.retry)} />
            {anyPolishButton}
          </>
        }
      >
        Couldn&apos;t load the polish these looks are for.
      </Notice>
    ) : include && looks.length === 0 && hasNoColor(include) ? (
      <Notice
        actions={
          <div className="space-y-2">
            <NoColorNote polish={include} returnTo={looksReturnTo} />
            {anyPolishButton}
          </div>
        }
      >
        Looks are put together by color, so {include.name} by {include.brand} can&apos;t be in one before it has a color.
      </Notice>
    ) : include ? (
      <Notice actions={anyPolishButton}>
        {!result || looks.length > 0
          ? `Looks with ${include.name} by ${include.brand}.`
          : ownedOnly && !isOwnedPolish(include)
            ? `You don't own ${include.name} by ${include.brand}, and Owned only is on.`
            : `None of our looks has a place for ${include.name} by ${include.brand}${ownedOnly ? " with only polishes you own" : ""}.`}
      </Notice>
    ) : null;
  const shortfallNotice = result && !ask?.include && !fromPile && ownedCount > 0 && looks.length < possible && (view === "vibe" || ownedOnly) && (
    <Notice
      actions={
        ownedOnly && (
          <Button type="button" size="sm" variant="outline" onClick={() => changeVibe({ ...vibe, ownedOnly: false })}>
            Show looks with polishes to add
          </Button>
        )
      }
    >
      {looks.length === 0
        ? view === "vibe"
          ? "None of our looks can be made only from polishes you own yet."
          : "None of these looks can be made only from polishes you own yet."
        : `Only ${looks.length} of ${possible} looks can be made from polishes you own${view === "vibe" ? " for this vibe" : ""}.`}
    </Notice>
  );
  const emptySteps = looks.flatMap((look) => look.steps).filter((step) => !step.polish).length;
  const somethingToAdd = looks.some((look) => look.steps.some((step) => step.source === "catalog"));
  /** What the user has of a set's colors; it names "What to add" only as far as there is something in it. */
  const ownedOfSet =
    ownedInLooks > 0
      ? `You own ${ownedInLooks} of the ${allPolishes.size} polishes in these looks.`
      : `None of your polishes come close to these colors yet.${
          !somethingToAdd ? "" : emptySteps === 0 ? " What to add shows the ones that would." : " What to add shows the ones we found."
        }`;

  /** The looks themselves, or why there are none: the same under a vibe and under a trend set. */
  const looksArea = (
    <>
      {failedFill && (
        <Notice alert actions={<TryAgainButton onClick={() => tryAgain(retryFill)} />}>
          {failedFill}
        </Notice>
      )}

      {ownedStatus === "error" ? (
        <ErrorState
          title="Couldn't load your collection"
          message="Looks are built from the polishes you own. Check your connection and try again."
          onRetry={() => tryAgain(retryOwned)}
          className="min-h-[240px]"
        />
      ) : !result ? (
        <BrandSpinner label="Mixing your looks…" />
      ) : (
        <div className="grid grid-cols-1 gap-4 @5xl:grid-cols-3">
          {looks.map((look, index) => {
            const entry = savedCopy(look);
            return (
              <LookCard
                key={look.templateId}
                look={look}
                returnTo={looksReturnTo}
                fill={!gaps.settled ? "loading" : gaps.failed ? "failed" : "ready"}
                saved={saved.ids.has(entry.id)}
                onWear={maniLog ? () => wearLook(look, index) : undefined}
                onSave={() => toggleSave(look)}
                onShop={() => setShoppingId(look.templateId)}
                onDetails={() => setDrawerId(look.templateId)}
                onCopy={() => void copyLook(look)}
                onShareLink={canShareLink ? () => shareLook(entry) : undefined}
                shared={Boolean(shares?.has(entry.id))}
                colorSearchHref={lookColorLabHref(look.steps, looksReturnTo)}
                onColorSearch={() => colorSearchOpened(look, "card", index)}
                backdrop={vibe.skinTone ? skinToneBackdropFor(vibe.skinTone) : undefined}
                onSwap={(stepIndex, polish) => swap(look, stepIndex, polish)}
                pileOnly={ask?.from !== undefined}
              />
            );
          })}
        </div>
      )}
    </>
  );
  const clearPileButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => changePile([])}>
      Show looks from my whole collection
    </Button>
  );
  /** What is said above the looks of a pile: the pair, why there is none, and who is left over. */
  const pileArea = pile && (
    <>
      {pile.polishes.length === 0 ? (
        <Notice
          actions={
            <>
              <ChangePileLink pile={pile}>Choose polishes</ChangePileLink>
              {clearPileButton}
            </>
          }
        >
          {destash === null
            ? "There are no looks to make from this pile."
            : pile.destash > 0
              ? "Polishes marked Destash are not used for looks, and there is nothing else in this pile."
              : "There is nothing in this pile that you own, so there are no looks to make from it."}
        </Notice>
      ) : pile.polishes.length < PILE_MIN ? (
        <Notice
          actions={
            <>
              <ChangePileLink pile={pile}>Choose more</ChangePileLink>
              <Button asChild size="sm" variant="outline" className="max-w-full">
                <Link href={looksWithPolishHref(pile.polishes[0].id)}>
                  <span className="truncate">Looks with {pile.polishes[0].name}</span>
                </Link>
              </Button>
            </>
          }
        >
          A pile needs at least {PILE_MIN} polishes, so that there is something to put together.
        </Notice>
      ) : pair ? (
        <PilePair
          pair={pair}
          rest={state.rest}
          returnTo={looksReturnTo}
          onWear={
            maniLog
              ? () =>
                  setWear({
                    entries: [
                      { shadeId: pair.polishes[0].id, role: "color" },
                      { shadeId: pair.polishes[1].id, role: "accent" },
                    ],
                  })
              : undefined
          }
        />
      ) : openQuestion && looks.length === 0 ? (
        <Notice actions={<ChangePileLink pile={pile}>Choose others</ChangePileLink>}>{noPairText(pile.polishes, state.rest)}</Notice>
      ) : null}
      {leftOver.map(({ kind, polishes, text }) => (
        <div key={kind} data-testid="pile-left-over">
          <p className="text-sm">{text}</p>
          {kind === "no-color" &&
            polishes
              .filter((polish) => polish.ownSubmitted)
              .map((polish) => (
                <Button key={polish.id} asChild size="sm" variant="link" className="max-w-full px-0">
                  <Link href={addColorHref(polish.id, looksReturnTo)}>
                    <span className="truncate">Add a color for {polish.name}</span>
                  </Link>
                </Button>
              ))}
        </div>
      ))}
    </>
  );
  const addPolishes = (
    <>
      <Button asChild size="sm" variant="outline">
        <Link href="/rapid-add">Rapid Add</Link>
      </Button>
      <Button asChild size="sm" variant="outline">
        <Link href="/polishes/import">Import your collection</Link>
      </Button>
    </>
  );
  const emptyCollectionNotice = (
    <Notice
      actions={
        <>
          {addPolishes}
          {vibe.ownedOnly && (
            <Button type="button" size="sm" variant="ghost" onClick={() => changeVibe({ ...vibe, ownedOnly: false })}>
              Show looks to shop for
            </Button>
          )}
        </>
      }
    >
      {vibe.ownedOnly
        ? "You haven't added polishes you own yet. Add a few bottles to see looks you can wear today."
        : "You haven't added polishes you own yet, so these looks are all to shop for. Add a few bottles to see looks you can wear today."}
    </Notice>
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="flex min-h-9 items-center justify-between gap-3">
          <h1 className="heading-page">Looks</h1>
          {view === "vibe" && (
            <Button type="button" variant="outline" onClick={shuffle} disabled={!result || (fromPile && looks.length === 0)}>
              <Shuffle aria-hidden />
              Shuffle
            </Button>
          )}
        </div>
        <p className="text-muted-foreground">{!fromPile ? VIEW_INTROS[view] : state.rest ? "Looks around the bottles you pulled out." : "Looks from only the bottles you pulled out."}</p>
      </div>

      <ViewSwitch
        label="Show"
        options={[
          { value: "vibe", label: "For your vibe" },
          ...(trendingLooks ? [{ value: "trending" as const, label: "Trending now" }] : []),
          { value: "saved", label: `Saved${saved.looks.length > 0 ? ` (${saved.looks.length})` : ""}` },
        ]}
        value={view}
        onChange={(next) => setPlace({ view: next })}
        className="max-sm:w-full max-sm:[&>button]:flex-auto"
      />

      {/* The only live region for the looks: one short sentence per change, never the cards themselves. */}
      <p role="status" className="sr-only">
        {view === "saved" ? "" : swapSaid && swapSaid.key === ask?.key ? swapSaid.text : looksSaid}
      </p>

      <div ref={contentRef} tabIndex={-1} className="outline-none">
        {view === "saved" ? (
          <SavedLooks
            looks={saved.looks}
            pendingIds={saved.pendingIds}
            unsentNameIds={saved.unsentNameIds}
            status={saved.status}
            onRetry={() => tryAgain(saved.retry)}
            shares={shares}
            onOpen={(look) => setPlace({ openLook: look.id })}
            onFindLooks={() => setPlace({ view: "vibe" })}
            onWear={maniLog ? wearSaved : undefined}
            onRename={renameLook}
            onUpload={(look) => void saveLook(look)}
            onRemove={removeLook}
          />
        ) : view === "trending" ? (
          <TrendingSets
            sets={trends.sets}
            open={openTrend}
            onOpen={(trendId) => setPlace({ trendId })}
            arrivals={trends.status}
            onRetryArrivals={() => tryAgain(trends.retry)}
            seasonsStale={trends.seasonsStale}
            linkedSetMissing={place.trendId !== null && !wantedTrend && trends.status !== "loading"}
            hemisphere={trends.hemisphere}
            onHemisphere={(side) => {
              trends.chooseHemisphere(side);
              // The open set may not be one of the other side's; that is no broken link.
              if (place.trendId) setPlace({ trendId: null });
            }}
            onLeave={() => setPlace({ view: "vibe" })}
          >
            <div className="@container space-y-4" aria-busy={ownedStatus === "loading" || (result !== null && !gaps.settled)}>
              {result && ownedCount === 0 ? (
                emptyCollectionNotice
              ) : (
                settled && looks.length > 0 && <p className="text-sm">{ownedOfSet}</p>
              )}
              {shortfallNotice}
              {!toppers && openTrend?.looks.some((look) => look.topper !== undefined) && (
                <p className="text-sm text-muted-foreground">Without toppers, as you chose under For your vibe.</p>
              )}
              {looksArea}
            </div>
          </TrendingSets>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            {pile && (
              <PileStrip
                pile={pile}
                rest={state.rest}
                canUseRest={pile.polishes.length >= PILE_MIN}
                onRestChange={(rest) => setState({ rest }, "pile")}
                onRemove={takeOutOfPile}
                onClear={() => changePile([])}
                onPick={() => setPicking(true)}
                returnTo={looksReturnTo}
                className="lg:col-span-2"
              />
            )}
            <aside aria-label="Choose a vibe" className="min-w-0 lg:sticky lg:top-6 lg:self-start">
              <VibeSelector vibe={vibe} onChange={changeVibe} toppers={toppers} onToppersChange={changeToppers} fromPile={fromPile} />
            </aside>

            <section
              aria-label={`Looks for ${vibeSummary}`}
              aria-busy={ownedStatus === "loading" || (result !== null && !gaps.settled)}
              className="@container min-w-0 space-y-4"
            >
              {result && ownedCount === 0 && !fromPile && emptyCollectionNotice}
              {includeNotice}
              {shortfallNotice}
              {pileArea}
              {included.status !== "error" && (!pile || result !== null) && looksArea}
            </section>
          </div>
        )}
      </div>

      {pile && <PilePickDialog open={picking} onOpenChange={setPicking} owned={owned ?? []} pile={pileIds} />}
      <LookDrawer
        look={drawerLook}
        vibe={ask?.vibe ?? vibe}
        templates={ask?.templates}
        catalogPool={substitutes.rows}
        catalogStatus={substitutes.failed ? "failed" : substitutes.settled ? "ready" : "loading"}
        onRetryCatalog={retryFill}
        returnTo={looksReturnTo}
        onOpenChange={(open) => {
          if (!open) setDrawerId(null);
        }}
        onSwap={(stepIndex, polish) => drawerLook && swap(drawerLook, stepIndex, polish)}
        pileOnly={ask?.from !== undefined}
        colorSearchHref={drawerLook ? lookColorLabHref(drawerLook.steps, looksReturnTo) : null}
        onColorSearch={() => {
          if (drawerLook) colorSearchOpened(drawerLook, "drawer", looks.indexOf(drawerLook));
        }}
      />
      <SavedLookDialog
        {...list}
        look={openLook}
        owned={ownedById}
        ownedLoading={ownedStatus === "loading"}
        onOpenChange={(open) => {
          if (!open) setPlace({ openLook: null });
        }}
        onWear={maniLog && ownedById && openLook ? () => wearSaved(openLook, saved.looks.indexOf(openLook)) : undefined}
        onCopyList={(look) => void copyShoppingList(look)}
        onShareLink={canShareLink && openLook ? () => shareLook(openLook) : undefined}
        shared={Boolean(openLook && shares?.has(openLook.id))}
        colorSearchHref={openLook ? lookColorLabHref(openLook.steps, looksReturnTo) : null}
        onColorSearch={() => {
          if (openLook) {
            const ownedSteps = openLook.steps.filter((s) => s.source === "owned").length;
            colorSearchOpened(
              { templateId: openLook.templateId, ownedSteps, missingSteps: openLook.steps.length - ownedSteps },
              "saved",
              saved.looks.indexOf(openLook)
            );
          }
        }}
      />
      <ShoppingListDialog
        {...list}
        look={looks.find((l) => l.templateId === shoppingId) ?? null}
        onOpenChange={(open) => {
          if (!open) setShoppingId(null);
        }}
        onCopy={(look) => void copyShoppingList(look)}
      />
      <LookShareDialog
        key={shareTarget?.lookKey ?? "none"}
        target={shareTarget}
        status={shareTarget ? shares?.get(shareTarget.lookKey) ?? null : null}
        links={sharesFailed ? "failed" : shares ? "ready" : "loading"}
        onReload={() => {
          // What was loaded before may no longer be true.
          setShares(null);
          setSharesFailed(false);
          setSharesAsked((n) => n + 1);
        }}
        onOpenChange={(open) => {
          if (!open) setShareTarget(null);
        }}
        onChange={shareChanged}
      />
      <ReplaceLookDialog
        request={fullAccount}
        looks={saved.looks}
        onCancel={() => setFullAccount(null)}
        onReplace={async (option) => {
          if (fullAccount) await saveLook(fullAccount.look, fullAccount.thenShare, { replace: option.id, endShare: option.shared });
        }}
      />
      <AddGuardDialog guard={activeGuard} onChoice={chooseGuard} returnTo={looksReturnTo} />
      {confirmDialog}

      {maniLog && (
        <ManiLogForm
          open={wear !== null}
          onOpenChange={(open) => {
            if (!open) setWear(null);
          }}
          todayIso={todayIso}
          collection={owned ?? []}
          collectionLoading={ownedStatus === "loading"}
          initialEntries={wear?.entries}
          look={wear?.look}
          onSaved={() => {
            worn();
            setWear(null);
          }}
          onUnconfirmed={worn}
        />
      )}
    </div>
  );
}
