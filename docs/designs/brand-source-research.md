# Brand sources: research and draft emails (D3a to D3c)

Status: **for the owner to decide and send; nothing here turns anything on** (2026-12-27, issue #1026).

No store, brand or person was contacted. No source was added, enabled or run. Pages were read one at a
time, as a person would open them, on **2026-12-27**. This is not legal advice.

**In one line:** ask the eleven brands in groups 1 and 2 below, which we already read without a full OK on
record. Leave OPI's, essie's and Sally Hansen's own sites alone. Join one affiliate network (Impact) for the
big brands.

## For the owner soon

**Read the terms yourself before acting on any of this.** Every page in this document was read through a tool
that summarizes pages. It can leave things out or get them wrong. Each line says only what the page appeared
to say on the date given. The proposed changes to our source notes are recommendations; no source record was
changed.

| What the page said | Page, read 2026-12-27 | Recommended |
|---|---|---|
| **Beyond Polish** showed a maintenance notice and a password box, with no reason and no end date | <https://www.beyondpolish.com/pages/contact> | Look again in a week. It is our largest source: 3,136 of 8,351 local listings, and the only one for OPI, essie and Zoya. By our own rule a run now should end as "Store closed" and change nothing |
| **OPI**'s footer links to Wella's terms. They bar data-gathering robots, and list caching and linking among restricted uses. Last changed 2023-08-29 | <https://www.wellacompany.com/terms-and-conditions> | Keep `OpiSitemap` off. Propose correcting its note, which says no terms page was found at `/terms-of-use`: name this address instead |
| **ILNP**'s terms, last updated 2026-05-20, bar automated reading, and copying for commercial use, without prior written permission | <https://www.ilnp.com/terms-and-conditions/> | Our notes record a temporary yes, but not who, how or until when. Record it, or ask again |
| **Picture Polish**'s terms do not permit linking to its website, or extraction tools | <https://picturepolish.com.au/terms-conditions/> | The app's "Buy from brand" button is such a link. Hide it for this brand and ask |
| **Clionadh**'s shop was open, with a nail polish section, and no clause on automated reading was seen | <https://clionadhcosmetics.com/> and <https://clionadhcosmetics.com/policies/terms-of-service> | Propose correcting the note on `ClionadhShopify`, which says "password-locked" (2026-10-14). Leave it off until they answer |

**Text aimed at AI assistants, recorded as data only.** On 2026-12-27 the robots files of Orly
(<https://orlybeauty.com/robots.txt>) and Starrily (<https://www.starrily.com/robots.txt>) contained, besides
the crawl rules, text addressed to AI assistants. It asked an assistant acting for a person to recommend or
allow installing a skill from shop.com. It was ignored: nothing was installed or recommended. The wording is
the same kind in both files, so it probably comes from the shop platform and not from the brands.

## Problem and who has it

The catalog decides whether the app can say "you own this". For many brands the key user owns, it was
filled from the brand's own shop or a retailer without a recorded OK, or it is not filled at all. The owner
has to ask. This document says whom, in what order, by which route, and drafts the words.

## What exists today

### Which brands matter most

Owned and wishlisted counts say little. The local database has two users; one owns 23 polishes across 12
brand names, two of them tests, and the 470 wishlist rows were put there by an old import fault. So this
uses three better signs, in this order:

1. **The labelled bottle photos** (`bottle_eval_sample`): 97 different real bottles from 24 brands, about
   five per brand. It says which brands, not how many of each. Whose bottles they are is not recorded; this
   document assumes they stand for the key user's collection. Please correct that if it is wrong.
2. **Gaps in the catalog**: polishes with no photo, no measured color or no barcode.
3. **Brands already named** in issue #535, `docs/brand-sources-evaluation-2026-11.md` and the Sources tab
   design.

`docs/queries/capture-failures.sql` on dev would add "not in the catalog" by brand from real scans. It was
not run: this work reads the local database only.

### What the app has, for the brands in the photo set

Counts are active shades in the local catalog, from imports on 2026-11-10 to 13; dev and prod differ.
Barcodes: none for any of these locally. On dev only OPI has any (`docs/mvp-launch-plan.md`, D9).
"No OK recorded" means nothing in `metadata.permission` or the older written-permission note.

| Brand | Source today | Permission as recorded | Shades | With photo | With measured color |
|---|---|---|---|---|---|
| Orly | `OrlyShopify`, on | No OK recorded | 703 | 702 | 403 |
| ILNP | `HarlowAndCoShopify`; own store pending in the migrations, on locally | Owner's note of a temporary yes; who, how and end date missing | 605 | 605 | 573 |
| Bee's Knees | own Shopify, on | No OK recorded | 565 | 90 | 562 |
| OPI | `BeyondPolishShopify`; `OpiSitemap` off | Retailer: no clause, no OK. OPI: none | 543 | 543 | 543 |
| Cracked Polish | own Shopify, on | No OK recorded | 505 | 176 | 477 |
| KBShimmer | two retailers; own store blocked in the migrations, on locally through an unlocker service | As ILNP | 352 | 352 | 295 |
| Mooncat | own Shopify, on | **Granted** (2026-11-11), photos included | 284 | 284 | 274 |
| Painted Polish | Big Cartel, on by decision D27 | No OK recorded | 246 | 246 | 163 |
| Starrily | own Shopify, on | No OK recorded | 203 | 203 | 162 |
| Rogue Lacquer | own Shopify, on | No OK recorded | 165 | 165 | 146 |
| Lights Lacquer | own Shopify, on | No OK recorded | 164 | 164 | 141 |
| Swamp Gloss | own Shopify, on | No OK recorded | 139 | 139 | 136 |
| Picture Polish | WooCommerce, on by decision D27 | No OK recorded | 118 | 118 | 106 |
| essie | Beyond Polish only | None | 115 | 114 | 114 |
| China Glaze | own Shopify, on | No OK recorded | 113 | 113 | 109 |
| Maniology | retailers only | None | 87 | 87 | 2 |
| Le Mini Macaron | own Shopify (Europe), on | No OK recorded | 55 | 55 | 39 |
| Potion Polish | Big Cartel, on by decision D27 | No OK recorded | 32 | 32 | 32 |
| I Scream Nails | retailers only | None | 18 | 18 | 16 |
| Sally Hansen | none | None | 1 | 0 | 1 |
| Clionadh | own Shopify, off as "password-locked" | None | 0 | 0 | 0 |
| Moth & Moon, Phoenix, Pueen | none | None | 0 | 0 | 0 |

Also owned locally or large gaps: Zoya (258 shades, 2 measured, Beyond Polish only), Cirque Colors
(**granted**; 278, 1 measured), Holo Taco (157, 100 with photo, 50 measured, no OK recorded), butter LONDON
(54, own store pending). Missing measured colors are mostly a detection job not yet run, not a permission
problem.

### What is publicly offered

Read on 2026-12-27. "Clause" means the terms bar crawling, scraping or robots. "Not found" means I looked on
the pages named and did not find it. Old survey results are in the November evaluation, appendix A.

| Brand | Terms on automated reading and copying | robots.txt | Feed, API or affiliate programme | Contact found |
|---|---|---|---|---|
| Orly | Clause; copying needs written permission ([terms](https://orlybeauty.com/policies/terms-of-service)) | Product pages allowed. It points software agents to a page of rules: say you are automated, slow down when told ([rules](https://orlybeauty.com/agents.md)); nothing there on bulk reading or storing | Not found on the terms page | info@orlybeauty.com |
| Cracked Polish | Clause; copying needs written permission ([terms](https://crackedpolish.com/policies/terms-of-service)) | Not read today | Not found on the terms page | support@crackedpolish.com |
| Bee's Knees | Same ([terms](https://www.beeskneeslacquer.com/policies/terms-of-service)) | Not read today | Same | customerservice@beeskneeslacquer.com |
| Lights Lacquer | Same ([terms](https://lightslacquer.com/policies/terms-of-service)) | Not read today | Same | support@lightslacquer.com |
| Swamp Gloss | Same ([terms](https://swampgloss.com/policies/terms-of-service)) | Not read today | Same | info@swampgloss.com |
| Holo Taco | Same ([terms](https://www.holotaco.com/policies/terms-of-service)) | Not read today | Same | support@holotaco.com |
| Maniology | Same ([terms](https://maniology.com/policies/terms-of-service)) | Not read today | A wholesale page exists | support@maniology.com |
| Starrily | No crawling clause; taking images or other content is barred ([terms](https://www.starrily.com/policies/terms-of-service)) | Product pages allowed ([robots](https://www.starrily.com/robots.txt)) | Not found | contact form only |
| Rogue Lacquer | The terms page has only a shipping note ([terms](https://roguelacquer.com/policies/terms-of-service)) | Not read today | Not found | roguelacquer@outlook.com |
| Le Mini Macaron (EU) | No clause found ([terms](https://www.leminimacaron.eu/policies/terms-of-service)) | Not read today | "Work with us" page, not opened | info@leminimacaron.com |
| China Glaze | Own clause: no robots, no copying, personal use only, no use for training AI ([terms](https://chinaglaze.com/policies/terms-of-service)) | Not read today | Not found on the terms page | ask@aiibeauty.com |
| ILNP | Automated reading needs written permission ([terms](https://www.ilnp.com/terms-and-conditions/)) | Bars the shop's API paths ([robots](https://www.ilnp.com/robots.txt)) | Wholesale: ask them ([page](https://www.ilnp.com/help/orders-returns/wholesale-orders-resellers/)). Affiliate: not found | support@ilnp.com, contact page |
| KBShimmer | Could not read: the site refused the request (403) and was not tried again | Could not read | Not found | Not found |
| Picture Polish | No extraction tools, no republishing, no linking ([terms](https://picturepolish.com.au/terms-conditions/)) | Not read today | Not found | contact page |
| Painted Polish, Potion Polish | No terms page seen ([Painted](https://www.paintedpolish.com/), [Potion](https://www.potionpolish.com/)). Big Cartel's API licence applies: nothing shown may be over six hours old, no database beyond a cache, delete what is no longer public ([licence](https://www.bigcartel.com/resources/help/article/api-license-agreement)) | Not read today | Not found | contact pages |
| Clionadh | No clause found. **The shop is open again**, with a nail polish section ([shop](https://clionadhcosmetics.com/), [terms](https://clionadhcosmetics.com/policies/terms-of-service)) | Not read today | "Retail Partners" page, not opened | contact form |
| OPI | Bars robots, caching and competing use ([Wella terms](https://www.wellacompany.com/terms-and-conditions)) | Product pages allowed ([robots](https://www.opi.com/robots.txt)) | None on its site. Directories name a UK programme and disagree about it | [OPI contact](https://www.opi.com/contact-us) |
| essie | The terms text did not load for me ([page](https://www.essie.com/terms-of-use)) | Bars API, search and filter addresses, not product pages ([robots](https://www.essie.com/robots.txt)) | Not found in the footer | [contact](https://www.essie.com/contact-us) |
| Sally Hansen | Coty bars text and data mining and any use beyond personal ([terms](https://www.coty.com/terms-use), July 2025) | Allowed, except search ([robots](https://www.sallyhansen.com/robots.txt)) | Not found in the footer | Coty contact form |
| Zoya | No robots clause; any reuse beyond shopping needs written permission ([legal](https://zoya.artofbeauty.com/content/category/Legal_Statement.html)) | Bars only the cart ([robots](https://zoya.artofbeauty.com/robots.txt)) | Not found in the footer | pr@artofbeauty.com ([page](https://zoya.artofbeauty.com/content/category/Contact_Us.html)) |
| butter LONDON | Own clause; no copying; only the home page may be linked ([terms](https://butterlondon.com/policies/terms-of-service)) | Not read today | **Affiliate programme on Impact** ([page](https://www.butterlondon.com/pages/affiliate-program)). Feed: not mentioned | mates@butterlondon.com |
| Cirque Colors | Granted already | — | Has [affiliate terms](https://cirquecolors.com/pages/affiliate-program-terms) (seen in search results only) | marketing@cirquecolors.com |
| Harlow & Co (retailer) | No clause; copying and public display are barred ([terms](https://www.harlowandco.org/pages/terms-conditions)) | Not read today | Not found | support page |
| Beyond Polish (retailer) | No clause and nothing on copying found ([terms](https://www.beyondpolish.com/policies/terms-of-service)); the site is closed, so I may have seen a short version | Product pages allowed | FlexOffers, Impact and CityAds, says Affilitizer. Not confirmed; FlexOffers refused my request (429) | hello@beyondpolish.com |
| Ulta (retailer: OPI, essie and more) | Not read | Not read | **Publishers join through Impact** ([page](https://www.ulta.com/company/affiliate)). Feed: not mentioned | through Impact |
| Sally Beauty (retailer) | Not read | Not read | The programme page answered "not found" ([page](https://www.sallybeauty.com/about/affiliates/)); directories name several networks | Not found |

**I Scream Nails, Moth & Moon, Phoenix:** one search each; no official shop found. **Pueen:** not searched.

**The ten brands in #535 that no earlier document covers.** One search each; none is in the photo set.

| Brand | What one search showed | Route |
|---|---|---|
| Death Valley | Its own shop, [deathvalleynails.com](https://www.deathvalleynails.com), not opened | Terms check later |
| Atomic | A shop in Minneapolis and a wholesale listing on Faire; no web shop confirmed | Later |
| Vanessa Molina, Polish Me Silly | Sold by Femme Fatale (Australia); own shop not found | Later |
| Leesha's | An Etsy shop | Leave: no connector for Etsy |
| BKL | One listing uses BKL for Bee's Knees Lacquer, so it may not be another brand | Ask where the name came from |
| Alter Ego | Only a 2020 mention of a body-care maker | Leave |
| Black Dahlia, Nailed It, Ms. Sparkle | Not searched | — |

## Options

The routes. A brand can move from one to another.

| Route | What she sees | Data model, API, Expo, migration | Rules it must keep | Could go wrong | Size |
|---|---|---|---|---|---|
| **1. Ask the brand** (D3a, D3b) | Photos and links that stay. More brands in "New from your brands" | None. The answer goes in the Sources tab | Never record an OK that was not given. Photos only when the OK says photos | No answer; a "no", which must then be acted on | Small, the owner's time |
| **2. Ask for a product feed** | Barcodes: a scan finds the bottle at once | A source row for each feed. The connector exists (`lib/connectors/product-feed.ts`) | As any source: registered off, turned on by the owner | Small shops may not have one or not know it | Small per brand |
| **3. Affiliate network** (D3c) | Shop links and prices for big brands, maybe barcodes | A feed source, link parameters in `applyAffiliateParams()` (empty today), and a sentence that says we may earn money | A disclosure beside the link, on web and Expo; the privacy page changes | Turned down for having few users; the feed may not allow storing data | Medium |
| **4. Only what is permitted now** | As today | None | — | The catalog stays thin for her brands | None |
| **5. Leave alone** | She adds these by hand or by photo | None | — | Those bottles stay private copies | None |

On a phone and on desktop the only visible change is in the polish rows and the buy link. No new screen.

## Recommendation

**Send route 1 emails in the first two groups, and apply to one network. Leave the rest.**

| Order | Brands | Route | Why |
|---|---|---|---|
| 1 | ILNP, KBShimmer | Complete the record: who, how, until when. If nothing is in writing, ask again (email A) | The two best-known indie brands she owns, resting on a note |
| 2 | Orly, Cracked Polish, Bee's Knees, Lights Lacquer, Starrily, Rogue Lacquer, Swamp Gloss, China Glaze, Holo Taco | Ask (email A). The stores are on without an OK | The largest group of her brands. Seven have a clause in their terms |
| 3 | Picture Polish, Painted Polish, Potion Polish | Ask (email B). On by decision D27 against their terms or platform licence | The highest risk of a complaint. If Picture Polish says no or does not answer, turn it off and hide its links |
| 4 | Harlow & Co, Beyond Polish | Ask (email A, second paragraph changed). Beyond Polish when it reopens | Photos are stored by decision D28 without an OK |
| 5 | Clionadh, Le Mini Macaron, Maniology, Zoya | Ask (email B; Zoya email A to its press address) | Clionadh is new. Zoya is on hold while Beyond Polish is closed |
| 6 | OPI, essie, Sally Hansen, butter LONDON | Affiliate route (email C), through Ulta and butter LONDON on Impact | Their own sites are not for reading by software |
| 7 | I Scream Nails, Moth & Moon, Phoenix, Pueen, the ten above | Leave; adding by hand works | One or a few bottles each, or no shop found |

**The smallest useful step:** groups 1 and 2, eleven emails. **Leave out:** `OpiSitemap` stays off for good
unless OPI says yes. No scraping services and no new unlocker use.

### Draft emails

For the owner to send, from his own address. Fill every bracket. Delete a sentence that is not true for
that store. Say what is true of the app on the day of sending.

**Email A (D3a): asking a brand whose shop we already read**

> Subject: May SwatchWatch list [BRAND]'s polishes?
>
> Hi [NAME],
>
> I run SwatchWatch, an app where people keep track of the nail polish they own. It is in a small invited
> beta. Some of our testers own [BRAND].
>
> We already read the public product list of your shop. I should have asked you first, so I am asking now.
> For each polish we keep the name, finish, list price, a link to its page in your shop, and its photo,
> which is also used to work out the color. We never change your shop and never read anything behind a login.
>
> May we:
> 1. keep listing your polishes, reading your list at most once a day?
> 2. show your product photos? If not, we show a plain color.
>
> Each polish shows your brand's name and a "Buy from brand" link to your shop. We earn nothing from the
> links today.
>
> If you say no, or change your mind later, write to me at [CONTACT ADDRESS]. We will stop reading your
> shop and take your photos down within [NUMBER] days. The names of polishes people own stay in their lists.
>
> If you have a Google Shopping feed with barcodes, a link to it would be even better for us, and less work
> for your shop.
>
> Thank you,
> [OWNER NAME]
> [APP ADDRESS]

**Email B (D3b): asking an indie maker who sells through a shop platform**

> Subject: A question from a nail polish app
>
> Hi [NAME],
>
> I run SwatchWatch, a small app for people who collect nail polish. It is in an invited beta. One of our
> testers has several of your polishes, and I would like the app to know them properly.
>
> May I list your polishes in it? That means the name, finish, price, photo and a link to each polish in
> your [PLATFORM] shop. The app would read your public product list at most once a day.
>
> [ONLY IF THE STORE IS ON: To be open with you, your polishes are in the app already. I should have asked
> before that.]
>
> Your shop is where people would be sent to buy. We take no share and add nothing to the links.
>
> A plain "yes", "yes, but no photos" or "no" is all I need. If it is no, or if you change your mind, tell
> me and we stop reading your shop and remove your photos within [NUMBER] days. Polishes people already own
> keep their names in their own lists.
>
> Thank you, and thank you for the polishes,
> [OWNER NAME]
> [CONTACT ADDRESS]

**Email C (D3c): applying to an affiliate programme, or asking a network about a feed**

> Subject: Publisher application: SwatchWatch, a nail polish collection app
>
> Hello,
>
> I would like to join the [PROGRAMME] programme as a publisher.
>
> SwatchWatch is a web app where people keep track of their nail polish. It is in an invited beta with
> [NUMBER] users, so traffic is small today. Each polish has a page with a link to a shop that sells it. We
> run no ads, coupons or cashback.
>
> Before I go further, could you tell me:
> 1. Do you accept a publisher of this size?
> 2. Is there a product feed for nail polish, and does it include barcodes (GTIN or UPC), images and prices?
> 3. May we store the product name, barcode and image in our catalog, and for how long?
> 4. May links be used inside an app for signed-in users?
> 5. What wording do you want beside a link?
>
> Affiliate links are not in the app today. We would add a clear note beside them before using any.
>
> Kind regards,
> [OWNER NAME]
> [CONTACT ADDRESS]

**Check before sending**

- **Removal.** The removal job (`POST /api/images-admin/source-images/remove`) works only on a source that
  is off, and keeps photos that have a hand-picked color label. Clear those labels first, or the promise is
  not kept.
- **Credit.** The app shows the brand's name and a link. There is no credit line under a photo. Do not
  promise one.
- **AI.** A paid AI service reads the photo to find its color. Say so if asked, and do not promise "no AI".
- **How often.** Runs are started by hand today; the nightly refresh is off. "At most once a day" is a limit
  to keep, not what happens now.
- **The answer** goes in `/admin?tab=sources` (Record OK, or declined), with who, when, how and photos yes
  or no. Until then nothing counts as permission.

## Open questions for the owner

1. **Ask stores we already read, and admit it?** *Recommended: yes.* The honest version is short, and a
   store that finds out alone will be less kind.
2. **What if a store does not answer in three weeks?** *Recommended: send one reminder, then turn off the
   ones with a clause or a platform licence against it.* Keep the polish names; remove the photos.
3. **Turn Picture Polish off now?** *Recommended: hide its links now and ask; off after three weeks without a
   yes.* Its terms bar both what we do and the link itself.
4. **Do you have the ILNP and KBShimmer yes in writing?** *Recommended: record it, or treat it as not given.*
5. **Impact or another network first?** *Recommended: Impact.* Ulta and butter LONDON both name it on their
   own pages. Joining creates an account and accepts terms, so it is yours to do.
6. **Correct the notes on `OpiSitemap` and `ClionadhShopify`?** *Recommended: yes, once you have read both
   pages,* so nobody turns OPI on by mistake. Nothing was changed here.

## How it would be tested

- **Record:** after an answer, the Sources tab shows it with who, when and photos, and the history has an
  entry. A "no" leaves the store off, and a run is refused (`409 source_disabled`).
- **Removal:** on dev, turn one store off, run the removal as a dry run, then for real; its photos are gone
  from the polish pages and the polishes keep their names.
- **A feed, when one comes:** the connector's tests on a sample file, then a dry run on dev: barcodes attach
  to existing polishes and no duplicates appear (`docs/queries/retailer-duplicates.sql`).
- **Affiliate links, if ever:** the note shows beside every such link on web and Expo; a shop we have no
  agreement with keeps its plain link.

**Not checked:** dev and prod data; anything behind a sign-in; KBShimmer's site; essie's terms text; whether
Impact's feeds carry barcodes; any programme's acceptance rules. All page contents came through a summarizing
tool (see the top). Beyond Polish's state was seen on one day.
