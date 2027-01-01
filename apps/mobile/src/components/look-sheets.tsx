import type { ReactNode } from "react";
import { Linking, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  applicationOrder,
  finishNotes,
  formatShoppingSubtotals,
  isEstimatedDisplayHex,
  resolveDisplayHex,
  safeOutboundUrl,
  shoppingItemsForLook,
  shoppingSubtotals,
  shopCandidatesForStep,
  wantedShade,
  type Look,
  type Polish,
  type ShoppingItem,
  type Vibe,
} from "swatchwatch-shared";
import { formatBuyPriceLine } from "@/lib/buy-price";
import { shoppingItemPriceLine, statusNow, type MovedStatuses } from "@/lib/looks";
import { useTheme } from "@/theme/theme";
import { ColorDot, Swatch } from "./swatch";
import { AppText, Button, CenteredState, Chip, ErrorBanner, Notice } from "./ui";

/** Open a brand page, only if it is a plain http/https link (the web renders these with `rel="nofollow"`). */
export function openBuyUrl(url: string | null | undefined): void {
  const safe = safeOutboundUrl(url);
  if (safe) void Linking.openURL(safe);
}

/** What came of a tap: said where the user is, in the open sheet or on the look's card. */
export interface LookFeedback {
  tone: "success" | "error";
  text: string;
}

export function LookFeedbackLine({ feedback, onDismiss }: { feedback: LookFeedback; onDismiss: () => void }) {
  return feedback.tone === "error" ? (
    <ErrorBanner message={feedback.text} onDismiss={onDismiss} testID="looks-feedback" />
  ) : (
    <Notice message={feedback.text} testID="looks-feedback" />
  );
}

function SheetFrame({
  visible,
  title,
  subtitle,
  status,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  /** Stays under the title while the content scrolls. */
  status?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {visible && (
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: theme.spacing(4), gap: theme.spacing(2) }}>
            <View style={{ flex: 1 }}>
              <AppText variant="heading" accessibilityRole="header" numberOfLines={2}>
                {title}
              </AppText>
              {subtitle ? (
                <AppText variant="small" muted>
                  {subtitle}
                </AppText>
              ) : null}
            </View>
            <Button title="Done" variant="ghost" compact onPress={onClose} />
          </View>
          {status ? <View style={{ paddingHorizontal: theme.spacing(4), paddingBottom: theme.spacing(3) }}>{status}</View> : null}
          <ScrollView contentContainerStyle={{ padding: theme.spacing(4), paddingTop: 0, gap: theme.spacing(5) }}>{children}</ScrollView>
        </SafeAreaView>
      )}
    </Modal>
  );
}

/** "Buy" for a catalog candidate: the brand link with its list price underneath. */
function BuyAction({ polish }: { polish: Polish }) {
  const theme = useTheme();
  const safe = safeOutboundUrl(polish.buyUrl);
  const price = safe ? formatBuyPriceLine(polish) : null;
  return (
    <View style={{ alignItems: "flex-end", gap: 2, maxWidth: 150 }}>
      <AppText variant="tiny" muted>
        To buy
      </AppText>
      {safe ? (
        <Button title="Buy from brand" variant="outline" compact accessibilityLabel={`Buy ${polish.name} from ${polish.brand}`} onPress={() => openBuyUrl(safe)} />
      ) : null}
      {price ? (
        <AppText variant="tiny" muted style={{ textAlign: "right", marginTop: theme.spacing(0.5) }}>
          {price}
        </AppText>
      ) : null}
    </View>
  );
}

/** Said beside a color that is only a guess from the shade's name (as in Color search). */
function EstimatedColorNote({ polish }: { polish: Polish }) {
  if (!isEstimatedDisplayHex(polish)) return null;
  return (
    <AppText variant="tiny" muted>
      Estimated color
    </AppText>
  );
}

function CandidateRow({ polish, action }: { polish: Polish; action: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
      <ColorDot hex={resolveDisplayHex(polish)} extraColors={polish.extraColors} size={22} />
      <View style={{ flex: 1 }}>
        <AppText variant="small" style={{ fontWeight: "600" }} numberOfLines={1}>
          {polish.name}
        </AppText>
        <AppText variant="tiny" muted numberOfLines={1}>
          {polish.brand}
        </AppText>
        <EstimatedColorNote polish={polish} />
      </View>
      {action}
    </View>
  );
}

/** The catalog shades near the open look's colors: on their way, or not loaded. */
export interface SheetCatalog {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

const CATALOG_FAILED = "Catalog shades couldn't be loaded, so only your own polishes are offered.";

/**
 * Substitutions for one step: the polishes to swap in (tap Use), which are owned ones and, after a
 * swap, the polish it replaced, even one to buy; then catalog shades to buy (same rule as the web
 * drawer; a catalog shade is never swapped in as if it were owned).
 */
function StepSubstitutes({
  look,
  stepIndex,
  pool,
  vibe,
  catalog,
  onSwap,
}: {
  look: Look;
  stepIndex: number;
  pool: readonly Polish[];
  vibe: Vibe;
  catalog: SheetCatalog;
  onSwap: (stepIndex: number, polish: Polish) => void;
}) {
  const theme = useTheme();
  const step = look.steps[stepIndex];
  const shop = shopCandidatesForStep(look, stepIndex, pool, vibe);
  if (step.alternatives.length === 0 && shop.length === 0) {
    return (
      <AppText variant="small" muted>
        {catalog.loading ? "Looking for substitutes…" : catalog.failed ? "None of your own polishes is close." : "No close substitutes found."}
      </AppText>
    );
  }
  return (
    <View style={{ gap: theme.spacing(2) }}>
      {step.alternatives.map((alt) => {
        const mine = alt.status === "owned";
        return (
          <CandidateRow
            key={`own-${alt.id}`}
            polish={alt}
            action={
              <Button
                title={mine ? "Use (owned)" : "Use (to buy)"}
                variant="outline"
                compact
                accessibilityLabel={mine ? `Use ${alt.name} from your collection` : `Use ${alt.name}, to buy`}
                onPress={() => onSwap(stepIndex, alt)}
              />
            }
          />
        );
      })}
      {shop.map((row) => (
        <CandidateRow key={`shop-${row.id}`} polish={row} action={<BuyAction polish={row} />} />
      ))}
    </View>
  );
}

/** Swap one step (web: the card's inline Swap list). */
export function SwapSheet({
  look,
  stepIndex,
  pool,
  vibe,
  catalog,
  onSwap,
  onClose,
}: {
  look: Look | null;
  /** The step to swap, by position (a look can have two accents). */
  stepIndex: number | null;
  pool: readonly Polish[];
  vibe: Vibe;
  catalog: SheetCatalog;
  onSwap: (stepIndex: number, polish: Polish) => void;
  onClose: () => void;
}) {
  const step = look && stepIndex !== null ? look.steps[stepIndex] : undefined;
  return (
    <SheetFrame visible={Boolean(look && step)} title={step ? `Swap ${step.label}` : "Swap"} subtitle={look?.name} status={catalog.failed ? <ErrorBanner message={CATALOG_FAILED} onRetry={catalog.onRetry} /> : null} onClose={onClose}>
      {look && step ? (
        <StepSubstitutes
          look={look}
          stepIndex={stepIndex!}
          pool={pool}
          vibe={vibe}
          catalog={catalog}
          onSwap={(index, polish) => {
            onSwap(index, polish);
            onClose();
          }}
        />
      ) : null}
    </SheetFrame>
  );
}

/** A look in detail (web: `LookDrawer`): application order, finish notes and per-step substitutions. */
export function LookDetailsSheet({
  look,
  pool,
  vibe,
  catalog,
  onSwap,
  onClose,
}: {
  look: Look | null;
  pool: readonly Polish[];
  vibe: Vibe;
  catalog: SheetCatalog;
  onSwap: (stepIndex: number, polish: Polish) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const order = look ? applicationOrder(look) : [];
  const notes = look ? finishNotes(look) : [];
  return (
    <SheetFrame visible={look !== null} title={look?.name ?? "Look"} subtitle={look ? `${look.description} · ${look.minutes} min` : undefined} status={catalog.failed ? <ErrorBanner message={CATALOG_FAILED} onRetry={catalog.onRetry} /> : null} onClose={onClose}>
      {look && (
        <>
          <View style={{ flexDirection: "row", gap: theme.spacing(1.5) }} accessibilityLabel={`${look.name} colors`}>
            {look.steps.map((step, i) => (
              <Swatch key={`${step.role}:${i}`} hex={step.hex} imageUrl={step.polish?.swatchImageUrl} size={44} />
            ))}
          </View>
          <View style={{ gap: theme.spacing(2) }}>
            <AppText variant="label" muted>
              How to apply it
            </AppText>
            {order.map((step, index) => (
              <AppText key={`${step.kind}-${index}`} variant="small">
                {index + 1}. <AppText variant="small" style={{ fontWeight: "600" }}>{step.title}.</AppText> {step.text}
              </AppText>
            ))}
          </View>
          {notes.length > 0 && (
            <View style={{ gap: theme.spacing(2) }}>
              <AppText variant="label" muted>
                Finish notes
              </AppText>
              {notes.map((note) => (
                <AppText key={note.finish} variant="small">
                  <AppText variant="small" style={{ fontWeight: "600", textTransform: "capitalize" }}>{note.finish}:</AppText> {note.note}
                </AppText>
              ))}
            </View>
          )}
          <View style={{ gap: theme.spacing(3) }}>
            <AppText variant="label" muted>
              Substitutions
            </AppText>
            {look.steps.map((step, index) => (
              <View key={`${step.role}:${index}`} style={{ gap: theme.spacing(1.5) }}>
                <AppText variant="tiny" muted>
                  {step.label}
                </AppText>
                <StepSubstitutes look={look} stepIndex={index} pool={pool} vibe={vibe} catalog={catalog} onSwap={onSwap} />
              </View>
            ))}
          </View>
        </>
      )}
    </SheetFrame>
  );
}

/**
 * "What to add" (web: `ShoppingListDialog`): the steps you don't own with a brand link and
 * list price, ♡ wishlist (through the add guard, done by the caller), per-currency subtotals and a
 * copyable text list.
 */
export function ShoppingListSheet({
  look,
  catalog,
  moved,
  busy,
  feedback,
  onDismissFeedback,
  onWishlist,
  onCopy,
  onClose,
}: {
  look: Look | null;
  /** For a saved look, whose polishes are asked for when it is opened. */
  catalog: SheetCatalog | null;
  moved: MovedStatuses;
  busy: ReadonlySet<string>;
  /** What came of ♡ or Copy: the page behind the sheet cannot be seen. */
  feedback: LookFeedback | null;
  onDismissFeedback: () => void;
  onWishlist: (polish: Polish) => void;
  onCopy: (look: Look) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const items = look ? shoppingItemsForLook(look) : [];
  const { subtotals, unpricedCount } = shoppingSubtotals(items);
  const subtotalText = formatShoppingSubtotals(subtotals);
  return (
    <SheetFrame visible={look !== null} title="What to add" subtitle={look?.name} status={feedback ? <LookFeedbackLine feedback={feedback} onDismiss={onDismissFeedback} /> : null} onClose={onClose}>
      {catalog?.loading ? (
        <CenteredState loading message="Checking what this look needs…" />
      ) : catalog?.failed ? (
        <ErrorBanner message="Couldn't check what you still need for this look." onRetry={catalog.onRetry} testID="look-shop-error" />
      ) : items.length === 0 ? (
        <AppText variant="small" muted>
          You own everything in this look.
        </AppText>
      ) : (
        <View style={{ gap: theme.spacing(4) }}>
          {items.map((item) => (
            <ShoppingRow key={`${item.role}:${item.polish?.id ?? item.targetHex}`} item={item} moved={moved} busy={busy} onWishlist={onWishlist} />
          ))}
          {subtotalText ? (
            <View style={{ gap: 2 }}>
              <AppText variant="small" style={{ fontWeight: "600" }}>
                Subtotal (brand list prices): {subtotalText}
              </AppText>
              {unpricedCount > 0 ? (
                <AppText variant="tiny" muted>
                  {unpricedCount} item{unpricedCount === 1 ? "" : "s"} without a price. Currencies are never added together.
                </AppText>
              ) : null}
            </View>
          ) : null}
          {look ? <Button title="Copy list" variant="outline" onPress={() => onCopy(look)} /> : null}
        </View>
      )}
    </SheetFrame>
  );
}

function ShoppingRow({
  item,
  moved,
  busy,
  onWishlist,
}: {
  item: ShoppingItem;
  moved: MovedStatuses;
  busy: ReadonlySet<string>;
  onWishlist: (polish: Polish) => void;
}) {
  const theme = useTheme();
  const polish = item.polish;
  const status = polish ? statusNow(polish, moved) : undefined;
  const priceLine = shoppingItemPriceLine(item);
  return (
    <View style={{ gap: theme.spacing(2) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(2) }}>
        <Swatch hex={item.hex} imageUrl={polish?.swatchImageUrl} size={40} />
        <View style={{ flex: 1 }}>
          <AppText variant="tiny" muted numberOfLines={1}>
            {item.label}
          </AppText>
          <AppText variant="small" style={{ fontWeight: "600" }} numberOfLines={2}>
            {polish ? `${polish.brand} — ${polish.name}` : `Any ${wantedShade(item)}`}
          </AppText>
          {polish ? <EstimatedColorNote polish={polish} /> : null}
          {priceLine ? (
            <AppText variant="tiny" muted>
              Brand price {priceLine}
            </AppText>
          ) : null}
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: theme.spacing(2), flexWrap: "wrap" }}>
        {item.buyUrl ? (
          <Button title="Buy from brand" variant="outline" compact accessibilityLabel={`Buy ${polish?.name ?? item.label} from ${polish?.brand ?? "the brand"}`} onPress={() => openBuyUrl(item.buyUrl)} />
        ) : null}
        {polish && item.canWishlist ? (
          status === "wishlist" ? (
            <Chip label="♡ Wishlist" tone="brand" />
          ) : status === "owned" ? (
            <Chip label="Owned ✓" tone="success" />
          ) : (
            <Button
              title="♡ Wishlist"
              variant="outline"
              compact
              disabled={busy.has(polish.id)}
              accessibilityLabel={`Add ${polish.name} to wishlist`}
              onPress={() => onWishlist(polish)}
            />
          )
        ) : null}
      </View>
    </View>
  );
}
