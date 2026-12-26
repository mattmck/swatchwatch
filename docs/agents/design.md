# Visual design (web)

Covers how the web app looks: the idea, the tokens and the shared pieces. Read it before changing `globals.css`, `components/ui/` or how a polish is shown.

**The idea: the polishes carry the color.** The page around them is neutral (no tint: a tint changes how a color next to it is seen), and nothing else on a page is strongly colored. No gradients, glows, colored stripes or purple shadows; the gradient belongs to the logo.

- **A polish is a painted nail tip:** `<PolishTip hex finishes topper size />` (`components/polish-tip.tsx`). Its display hex fills the shape and the finish is light on top (`.polish-paint[data-paint=…]` in `globals.css`; `paintFor()` in `lib/polish-paint.ts` picks one of ten paints from the finishes). The shape is used for polishes only. It is decorative: the name always stands beside it. A color that is no polish (a harmony target, a picked color) stays a round `ColorDot`.
- **The dashboard's rack** (`components/collection-rack.tsx`, `rackOf()`): the owned colors by hue along the columns, light to dark down each, greys last; at most 120 tips on a phone and 250 on wide screens, taken evenly.
- **The polish page** opens in the polish's own color (`.polish-flood`). Its words are black or white by `inkOn()`, at least 4.5:1 on every color (tested); the finish shines in a strip of its own, above the words on a phone and beside them on wide screens, so nothing lightens the color under them.
- **Finish labels are grey.** The tip shows the finish; colored labels competed with the polishes.

**Tokens** (`globals.css`; `npm run sync:design-tokens` after a change, the mobile app takes its colors from them): `primary` is the brand's deep purple in light and lilac in dark; `accent` is the pale pink of what is selected; `input` is the outline of a field and keeps 3:1 on a card; text keeps 4.5:1 on every surface. `shadow-float` is for what floats (menus, dialogs, toasts), cards are flat.

**Type:** Mona Sans, one variable file. Headings use its wide cut through `heading-page`, `heading-section`, `heading-card`. `tabular-nums` is switched off globally because the font's fixed-width zero is slashed. `font-mono` is the system's.

**Motion:** the light on a polish sweeps in once when it opens (`animate-paint`); the loading tips are painted in turn (`BrandSpinner`). Buttons change color, they do not move. "Reduce motion" turns all of it off.
