# Visual design (web)

Covers how the web app looks: the idea, the tokens and the shared pieces. Read it before changing `globals.css`, `components/ui/` or how a polish is shown.

**The idea: the polishes carry the color.** The page around them is neutral (no tint: a tint changes how a color next to it is seen), and nothing else on a page is strongly colored. No gradients, glows, colored stripes or purple shadows; the gradient belongs to the logo.

- **A polish is a painted nail tip:** `<PolishSwatch polish size />` for a polish, `<PolishTip hex … />` for the tip alone (`components/polish-tip.tsx`). Its display hex fills the shape and the finish is light on top (`.polish-paint[data-paint=…]` in `globals.css`; `paintFor()` in `lib/polish-paint.ts` picks one of ten paints from the recorded finishes; none, or one we cannot draw, is a plain gloss, never a guess). The shape is used for polishes only. A color that is no polish (a harmony target, a picked color) stays a round `ColorDot`.
- **A guessed color looks guessed:** when the hex comes only from the name (`isEstimatedDisplayHex`) the tip has no wet shine and a dashed edge (in the rack, where dashes would not show, only the shine is missing).
- **Nothing rests on seeing color:** `PolishSwatch` says its color family in words to a screen reader ("Pink, guessed from the name"); inside a link or a button it is `decorative` and `SwatchWords` adds them after the name. The rack is one image whose label counts the families.
- **The tip leads, a photo follows.** A row without a product photo, or with one that cannot be loaded (`SwatchThumbnail hideWhenMissing`), shows no empty square. Polish names are underlined: they are links, and their color no longer says so.
- **The dashboard by collection size:** up to 10 polishes are shown one by one with their names ("Your polishes"); more make the rack (`components/collection-rack.tsx`, `rackOf()`): the owned colors by hue along the columns, light to dark down each, greys last, at most 120 tips on a phone and 250 on wide screens, taken evenly. It is plain CSS, no images. "Pick for me" follows it directly, so the next step is on the first phone screen, and loads the collection only when asked for a pick.
- **The landing page and the share pages** show the catalog the same way: `components/catalog-chart.tsx`, a sample the API spreads evenly over hues and lightness. Its tips are painted once, column by column, when the colors arrive.
- **The polish page** opens in the polish's own color (`.polish-flood`). Its words are black or white by `inkOn()`, at least 4.5:1 on every color (tested); the finish shines in a strip of its own, above the words on a phone and beside them on wide screens, so nothing lightens the color under them.
- **One wording for adding:** "Add to collection"; "Add" only where a button is too small for it, with the full words in its label and tooltip. Never "Own".
- **Finish labels are grey.** The tip shows the finish; colored labels competed with the polishes.

**Tokens** (`globals.css`): `primary` is the brand's deep purple in light and lilac in dark, and the one color for actions (`Button` `default` and `brand` are the same); `accent` is the pale pink of what is selected; `input` is the outline of a field and keeps 3:1 on a card; text keeps 4.5:1 on every surface. `shadow-float` is for what floats (menus, dialogs, toasts), cards are flat. Fields, selects and text areas are `border-input bg-card`. Toasts (`ui/sonner.tsx`) are a card whose icon says how it went; Sonner's `richColors` stays off, it ignores our themes.

**Mobile keeps its old colors for now.** `scripts/mobile-theme.css` pins them and `npm run sync:design-tokens` reads that file. For the mobile app to take this look: point `scripts/sync-design-tokens.mjs` back at `globals.css` and delete the pin, draw the tip in React Native (SVG or Skia: the CSS paints do not carry over), add Mona Sans, and check every screen.

**Type:** Mona Sans, one variable file, served from our own site by `next/font` with `font-display: swap` and preloaded; its licence (SIL OFL 1.1) ships at `/licenses/mona-sans-OFL.txt`. Headings use its wide cut through `heading-page`, `heading-section`, `heading-card`. `tabular-nums` is switched off globally because the font's fixed-width zero is slashed. `font-mono` is the system's.

**Motion:** the light on a polish sweeps in once when it opens (`animate-paint`); the loading tips are painted in turn (`BrandSpinner`), and so is the catalog's chart, once. Buttons change color, they do not move. "Reduce motion" turns all of it off.
