# Launch radar: design for a decision

Status: **for the owner to decide; nothing built** (2026-12-27, issue #1026, `dev-future`).

**In one line:** show "New from your brands", a plain list of recent arrivals from brands she already has,
with one tap to the wishlist. No following, no notifications and no new source in the first slice. It is
worth nothing until the nightly catalog refresh is on.

## Problem and who has it

The key user watches new launches. Small brands release several polishes on one day and some sell out. She
follows them on social media. The app knows her brands and re-reads some of their stores, but never says
"Mooncat added nine polishes".

**What was already written.** One line in `docs/plan-2026-11-10-rapid-add-and-catalog.md` ("Launch radar
(releases, trends, swatch videos)", parked), one in `docs/ship-plan-2026-11-25.md`, one in
`docs/mvp-launch-plan.md` (stay parked) and the plan's own rows. The closest built thing is "Trending now"
in Looks (#999), which already computes colors that stand out among new arrivals. No earlier design exists.

## What exists today

| Fact | Where | Can we trust it? |
|---|---|---|
| Launch date | `shade.release_year` | **Empty for every shade** in the local catalog. No connector writes it |
| When we first saw a shade | `shade.created_at`, `shade_source_product.first_seen_at` | True, but it is the day of *our* import. 7,574 local shades were created on only 8 days, 6,723 of them on 2026-11-10 |
| When the store listed it | `external_product.normalized_json ->> 'publishedAt'`, written by the Shopify connectors | **The best signal, and nothing uses it.** Present on every Shopify listing. WooCommerce and Big Cartel stores (KBShimmer, Picture Polish, Painted Polish, Potion Polish) give none |
| Collection | `shade.collection` | Poor. Set on 396 of 7,350 active shades, and 168 of those are store lists such as "all-products" and "everything" |
| Gone from the store | `external_product.missing_since` | Good, after a complete read |
| Nightly refresh | timer `catalog-refresh`, `CATALOG_REFRESH_ENABLED` (#532) | Built and **off** in dev and prod |
| Computed trends | `GET /api/looks/trends`, `lib/look-arrivals.ts` | Works on `shade.created_at` and skips a brand while it is being imported |
| Following a brand | — | None: no table, no screen |
| Email or push messages | — | None: no code, no service, no permission asked |

**How good is the store's date?** Read from the local catalog on 2026-12-27:

- For 6,650 shades with a store date, our first sight came 884 days later (middle value). So "first seen"
  alone would call six-year-old polishes new.
- The store date alone is not safe either. On about 940 brand-store listings it is more than 30 days later
  than the day the product was created: a listing prepared early, or taken down and published again.
- A retailer's date is not a launch date. For 280 shades listed by both, the retailer was a month and a
  half later (middle value), and earlier in 49 cases.
- Grouped by brand and day, the brand stores' dates look like real releases: Mooncat, nine polishes on
  30 October; Bee's Knees, twelve on 9 October; Orly, six on 30 September.
- In the 60 days before the November import, by the rule below: Cracked Polish 32, Bee's Knees 26, Orly 21,
  Mooncat 16, Rogue Lacquer 14, Lights Lacquer 1.
- Six of the 35 rows from Orly and Rogue were not single polishes ("The Afterparty Lacquer 6PIX", "Club
  Tropicana Color Pass Box", "Hanukkah Mystery 26'"). The list needs that cleaned first, or it looks silly.

**Which brands may it cover?** The rule for this design: only a brand whose own store has an OK recorded in
`data_source.metadata.permission` (or the older written-permission note), or whose terms were read and have
no clause against automated reading. In the local database:

| Brand stores that are on | Count | Which |
|---|---|---|
| OK on record | 7 | Mooncat, Cupcake Polish, Cirque Colors, Emily de Molly, Stella Chroma, Lemming Lacquer, Sweet & Sour Lacquer |
| Terms read, no clause | 12 | Alchemy, Côte, Deborah Lippmann, Londontown, Manucurist, Night Owl, Noodles, Olive & June, Pahlish, Penelope Luz, Piggy Paint, wet n wild |
| On, **no OK recorded** | 28 | Orly, Cracked Polish, Bee's Knees, Rogue, Starrily, Lights Lacquer, Holo Taco, China Glaze, ILNP, KBShimmer and others |

Of the brands in the photographed bottle set (our best guess at what she owns, see
`docs/designs/brand-source-research.md`), **only Mooncat is in the first two rows.** So the permission
emails decide how useful this is, more than the code does.

## The rule for "new"

> A polish is new when the **earlier** of these two dates is in the last 60 days: the day its brand's own
> store listed it, and the day SwatchWatch first saw it.

- A first import of an old catalog is not news: the store dates are old.
- A listing published again is not news: we saw it long ago.
- A store that gives no date counts only by the first sight, and only while the brand's older polishes
  outnumber its new ones. `look-arrivals.ts` uses the same guard.
- Retailer dates never count.
- Only shared, active, unmerged polishes; no accessories, sets, boxes or mystery bags.

The words must match what we know: "Listed by Mooncat on 30 October", or "New to SwatchWatch". Never
"released", "launching" or "coming soon".

## Options

### Option A: "New from your brands" (small to medium, recommended)

"Your brands" are the brands of polishes she owns or has on her wishlist. Nothing to set up.

- **Phone, 375 px:** a dashboard card, "New from your brands: 9 from Mooncat, 5 from Cirque", only when
  there is something. It opens a page grouped by brand and day, newest first. Each row has the swatch,
  name, finish, price if known, "You own something close" from the existing duplicate check, and ♡.
- **Desktop:** the same page with a grid of cards per release.
- **Empty states:** "Nothing new from your brands in the last 60 days", with a link to all new polishes;
  and one line on which of her brands we cannot check.
- **Data model:** none for the first version. The date is computed from the listing rows. If it is slow,
  store it: `shade.arrived_at TIMESTAMPTZ`, written by ingestion and only ever moved earlier.
- **API:** `GET /api/polishes?arrivedWithin=60&brands=mine&sortBy=arrived`, so paging, visibility, caching
  and row actions come with it. Rows gain optional `arrivedAt` and `arrivedBasis: 'store' | 'first-seen'`.
- **Expo:** the same request, as a card on Home and a screen.
- **Migration and backfill:** a feature row, `launchRadar`, off. Nothing else.
- **Main pieces:** the date rule in one place, used here and by `look-arrivals.ts`; the filter; the page;
  the card; a stricter filter for sets and boxes.

### Option B: follow brands, and "new since you last looked" (medium)

- **Phone and desktop:** a Follow button on a brand, a list of followed brands, a dot on the card for
  releases since her last visit, and following a brand she does not own yet.
- **Data model:**

  ```sql
  CREATE TABLE user_brand_follow (
    user_id  BIGINT NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
    brand_id BIGINT NOT NULL REFERENCES brand(brand_id) ON DELETE CASCADE,
    followed BOOLEAN NOT NULL DEFAULT true,   -- false = "not this one", for a brand she owns
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, brand_id)
  );
  ALTER TABLE app_user ADD COLUMN arrivals_seen_at TIMESTAMPTZ;
  ```

- **API:** `GET`, `PUT`, `DELETE /api/brand-follows/{brandId}`, scoped by `user_id`. `brands=mine` then
  means owned, wishlisted or followed, minus the ones turned off.
- **Expo:** the same.
- **Migration and backfill:** one migration. Account merge and account deletion must handle the table.
- **Could go wrong:** there is no brand page to put the button on, so this also means a brand page.

### Option C: tell her (large)

A weekly email or a push message, and coming launches.

- **Phone and desktop:** settings for what and how often, and a way to stop from the message itself.
- **Data model:** message settings, a log of what was sent, device tokens.
- **API:** a scheduled job that writes to users, unsubscribe links, a sending service.
- **Expo:** push needs a paid Apple account and a build that goes through it.
- **Could go wrong:** a wrong "new" costs far more in a message than on a page. Coming launches are not in
  our data at all: a store lists a product when it publishes it. Any source for them (social media,
  newsletters) would need permission we do not have.

**Rules that hold for every option**

- No new source and no extra request to any store. It reads what ingestion already stored.
- The API filters by the date and the permission. The client never sorts a page by date or color.
- ♡ goes through the add guard as everywhere else, and calls `invalidatePolishCachesForUser()`.
- Colors guessed from a name are marked "Estimated color". A new polish often has no measured color yet.
- What she follows is her own data: in her export, never on a shared page, deleted with the account.

## Recommendation

**Option A, after two things that are not code.**

1. The nightly refresh runs on dev for two weeks (#532). Without it the newest polish in the catalog is as
   old as the last import, and the page would be empty or wrong.
2. The permission emails go out, first to the brands she owns.

Then build A in this order: the date rule with tests, shared with "Trending now"; the set and box filter;
the page; the dashboard card. Look at four weeks of real data. Build B only if she wants a brand she does
not own, or wants to silence one.

**Season and trend sets** already live in Looks under "Trending now". Link the two both ways: a release can
offer "Looks with these colors" when `trendingLooks` is on, and the computed set "from brands you own" can
link to the list behind it. Do not show the same thing twice on the dashboard.

**Leave out:** following, notifications, coming launches, swatch videos, price drops, "back in stock",
retailer arrivals, and any brand without a permitted store.

**The honest limits, to be shown in the app:** we check about once a night at best; we cover only some
brands; a polish can sell out before we see it; and "new" means the store listed it, not that it was just
made.

## Open questions for the owner

1. **Should the list leave out brands that are on but have no OK recorded?**
   *Recommended: yes.* Their polishes are in the catalog already, so showing them makes no new request. But
   "new from X" is a feature about that store, and it is the first thing a store would notice.
2. **Will you turn the nightly refresh on for dev now?**
   *Recommended: yes, on dev only, for two weeks,* then look at the job results and the cost. Stored color
   names are reused since #902, so most nights should need few AI calls. That was not measured here.
3. **Are "her brands" the ones she owns or wishes for?**
   *Recommended: yes.* It needs no setup. Following comes later if she asks.
4. **How far back?** *Recommended: 60 days,* the same as "Trending now". 30 days hid Bee's Knees' two
   autumn releases.
5. **Any message outside the app?** *Recommended: no.* Decide again when the page has been right for a
   month.
6. **Name of the page?** *Recommended: "New from your brands".* "Launch radar" promises launches before they
   happen.

## How it would be tested

- **Unit tests of the date rule:** first import of an old catalog; published again; a store without dates;
  a retailer's earlier date ignored; a date in the future; the edge of the 60 days.
- **Against the real shapes:** the six set and box names above are left out, and the Mooncat release of 30
  October gives nine rows in one group.
- **Live-host e2e:** a brand with no recorded OK never appears; another user's private polish never
  appears; "mine" changes at once after an add; two users see their own brands.
- **Same rule in both places:** "Trending now" and this list agree on which polishes are new.
- **Playwright at 375 px and desktop:** the card shows and hides, ♡ works in one tap and warns about a
  close duplicate, the empty state names what is not checked.
- **On dev, by eye:** for two weeks compare the list with three brands' own "new" pages, opened by a person.

**Not checked for this document:** dev and prod dates (a refreshed catalog will differ from the local one),
what a nightly refresh costs today, how many launches sell out within a day.
