# Words and sources: a checked color, a shop's lists, a typed currency

- ✅ Three findings of the fifth audit of `dev-future` (#1132, 2026-12-29). Web, Expo app, `packages/shared`, and one field in the polishes API. No migration, no change to stored data.

## What changed

**1. A color an admin picked is not "from the brand".** A hex set from a label (`vendor_hex_source = 'manual_label'`), which every labeled thermal has, now reads "#2E6B4F, checked by SwatchWatch" on the polish page and in the Expo app, and "Checked color" under On the nail. `GET /api/polishes` sends `vendorHexChecked`; who set it, when and from which label stay admin-only. Ingestion still never replaces such a hex.

**2. A shop's list is not shown as a collection or a finish.** "Mooncat · all-products", "Holo Taco · chrome" and the finish "All-products" are gone from Photo Match, Color Search, the polish page, similar colors, the lists of similar polishes you own, the suggestions of the add form, the dashboard's top finishes, the offer to use the catalog's polish, and the Expo app. Photo Match shows every finish, as the other lists do; it showed the old single one. The rule: `docs/agents/catalog-finishes-and-categories.md`.

What the local catalog holds (7,574 shades, older than dev and prod): 396 shades have a collection, 56 different ones.

| | Values | Shades |
|---|---|---|
| Hidden, a shop's list | `all-products` 150, `everything` 18, `retirement` 16, `dearly-departed` 13, `best-seller` 6, `soon-retiring` 1, `nail-tool` 1 | 205 |
| Hidden, a finish | `holographic` 23, `glitter` 16, `chrome` 16, `crushed-holographic` 10, `metallic` 6, `magnetic` 5, `iridescent` 4 | 80 |
| Shown | 42 others, such as `danse-macabre`, `birthstone`, "Iconic Shades" | 111 |

All of the hidden ones are Mooncat's and Holo Taco's. `dearly-departed` is Mooncat's list of discontinued polishes (each is tagged `status:discontinued`) and `retirement` is Holo Taco's. In `shade.finish` 198 shades hold a shop's list (`nail-polish` and `essentials` too), and 6 of them have no other finish: they say "Not known yet" now.

**3. A currency typed with the price.** "€9" fills the Currency field with EUR and says "EUR, from the price you typed." A currency the user chose, or that was saved, stays, with "The price says EUR, but this stays USD unless you change it." "$" is not guessed. The forms and the CSV import have one reader (`parsePriceInput`), with a test that runs the same texts through both. A filled currency is taken back when the price turns into "$9"; a bare "9" keeps it. In the app's Edit details the currency the sheet only offers counts as not chosen, also when the sheet opens again after a failed save.

A form takes three letters for a currency only when they are one (`money/currency-codes.ts`): "9 pcs" and "SFr 9" are refused. The import still takes any three letters, as before; that is the one difference left.

Because the two readers agree on the rest now:

| Typed | Form before | Import before | Both now |
|---|---|---|---|
| `USD 9.99` | refused | 9.99 USD | 9.99 USD |
| `€` alone | no price | refused | refused |
| `12€50`, `1$2` | 1250, 12 | 1250 EUR, refused | refused: a sign inside a number is a guess |
| `₽900` (a sign that is not known) | 900 | refused | 900, no currency |
| `1'234.50` | 1234.50 | refused | 1234.50 |

## Owner's part

- **The two phrases are proposals:** "checked by SwatchWatch" (after the color) and "Checked color" (under its square). To change them, edit the `checked` line of `COLOR_SOURCE_WORDS` in `packages/shared/src/color/color-source.ts`; three tests name the words (`color-source.test.ts`, `apps/mobile/tests/search.test.tsx`, `apps/web/e2e/polish-detail.spec.ts`).
- **"dearly-departed" and "retirement"** are hidden as shop lists. To show one again, take it out of `SHOP_LISTS` in `packages/shared/src/constants/shop-handles.ts`.
- **A color typed in the review queue still reads "from the brand":** approving a submission with another hex stores it as the brand's (`vendor`), as before. Is that wanted, or should it say "checked by SwatchWatch" too?
- **A real collection named exactly like a finish or a shop word is hidden too:** a brand's "Essentials" or "Metallics" would not show, because only the name is known. The local catalog has none.

## Not done

- **The Collection column of the desktop list on `/polishes`** (1280 px and wider) still shows the stored name: another change was rewriting that page. It needs `shownCollection(polish) ?? "—"` in place of `polish.collection ?? "—"`.
- The CSV and JSON export keep the stored values, as does the search in collection names.
- A real collection stored as a handle is shown as it is stored ("danse-macabre", not "Danse Macabre").
- Stored handles are not cleaned up. That needs ingestion to stop recognizing shades by them first.
