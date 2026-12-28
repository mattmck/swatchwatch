# Sources and brands we cannot read — survey, 2026-12-28 (#1060)

Every source that fails or is refused, and every wanted brand without a source, with what it would take. It updates the
storefront probe in [brand-sources-evaluation-2026-11.md](brand-sources-evaluation-2026-11.md) (appendix A).

**Method.** Plain GET requests, 1.5 to 2 seconds apart per site: `robots.txt`, the home page, the linked terms page, then the
product list only when neither forbids it. A bot check, a password page or a robots.txt refusal ended the visit. About 135
addresses were tried; for small makers the address was guessed from the name, so "no answer" may be a wrong guess.

**Classes.** *Existing connector*: a `data_source` row, plus a store filter or title parser. *New connector*: needs code of its
own. *Refused*: the shop blocks us or its terms forbid automated reading; left alone. *Permission*: readable in practice, but its
terms ask for written consent first.

## Read against the shop's terms, by the owner's decision (#1073)

On 2026-12-28 the owner decided, after reading this survey, to read seven brands although their terms forbid automated reading or
ask for written consent, to store their pictures, and to carry the risk. **No store has given an OK.** The rules that stay:
robots.txt is obeyed, a bot check, login or password page ends the run, and pages are read about one per second.

The rows are registered disabled and pending, so each environment runs them only once the owner turns them on there.

| Brand | Source | What its terms say | How it is read |
|---|---|---|---|
| Revlon | `RevlonSitemap` (#1073) | [Terms of use](https://www.revlon.com/en/us/pages/terms-of-use), section 5: no robot, spider, page-scrape or equivalent manual process | Two product pages; their structured data lists every shade |
| Zoya | `ZoyaSitemap` (#1074) | [Legal statement](https://zoya.artofbeauty.com/content/category/Legal_Statement.html): shopping only, anything else needs written permission | One page per item, about 920 pages |
| Nails.INC | `NailsIncShopify` (#1075) | [Terms and conditions](https://nailsinc.com/pages/terms-conditions): no copying or republishing without written permission | Shopify product list, UK listings only |
| Sally Hansen | `SallyHansenSitemap` (#1076) | [Terms of use](https://www.sallyhansen.com/en-us/terms-of-use): no extraction, text or data mining | One page per line, with barcode and the shop's own color |
| Essie | `EssieSitemap` (#1077) | [Terms of use](https://www.essie.com/terms-of-use), prohibited conduct (u): no harvesting, scraping, crawling or spidering | One page per shade |
| Morgan Taylor | `MorganTaylorSitemap` (#1078) | [Terms](https://gelish.com/terms): no data mining, robots or data gathering | The lacquer line's color pages on gelish.com; Gelish gel is left out |
| Sinful Colors | `SinfulColorsSitemap` (#1079) | [Terms of use](https://www.sinfulcolors.com/terms-of-use), "Prohibited Activities": as Revlon | One page per shade |

## Revlon

revlon.com left Shopify (`/products.json` answers 404) for Adobe AEM. robots.txt allows the site, and nail colour is two product
pages. Section 5 of its [terms of use](https://www.revlon.com/en/us/pages/terms-of-use) forbids any robot, spider, page-scrape or
"equivalent manual process", so the survey stopped there and `RevlonShopify` became known-blocked. After the owner's decision above,
`RevlonSitemap` reads the two pages instead.

## Sources we have that cannot be read

| Source | Now | Class | What it takes |
|---|---|---|---|
| Revlon | 404; terms forbid robots | Refused | Written OK or a feed |
| KBShimmer (`KbshimmerWooCommerce`) | Cloudflare check on every path | Refused | The shop lets our reader through. Harlow & Co lists its polishes |
| Beyond Polish (retailer) | 401, password page | Refused | The shop opens again, or tells us why we are refused |
| Kathleen & Co, Penelope Luz, Ethereal Lacquer | 401, password page | Closed | Nothing to build: they work again when the shop opens |
| Potion Polish (Shopify) | Moved to Big Cartel | Replaced | Nothing: `PotionPolishBigCartel` reads it |
| Clionadh Cosmetics | **Open again**, 399 products, 133 single polishes | Existing connector | #1066 |

## Brands without a source

### Large brands

| Brand | Finding | Class |
|---|---|---|
| Essie, Maybelline (L'Oréal) | essie.com's terms forbid harvesting, scraping, crawling and spidering. Maybelline has the same owner; its terms text loads by script and was not read | Refused |
| Sally Hansen, Rimmel (Coty) | Terms forbid extraction and text or data mining | Refused |
| Sinful Colors (Revlon) | Same clause as Revlon | Refused |
| Gelish, Morgan Taylor | Terms forbid robots and data gathering | Refused |
| Zoya | Open site, 922 item pages, no JSON-LD. Terms allow use only for shopping; anything else needs written consent. With an OK: a new connector that reads its item pages | Permission |
| Nails.INC | Shopify, readable; terms forbid copying without consent | Permission |
| Essence, Catrice, L.A. Colors, KISS, J.Cat, SpaRitual, Cuccio, Duri, Barielle, Pear Nova, Mischo, Floss Gloss, NailKind, Maniology, What's Up Nails, Flower Beauty | Shopify; terms carry an automated-access clause | Permission |
| Jessica | WooCommerce Store API open, 311 products; no terms page found | Existing connector (#1064) |
| KIKO | Shopify, a make-up shop with codes for product types; hardly any polish seen | Not worth it |
| LeChat | WooCommerce, Store API answers 500; mostly gel | Not worth it |
| Ciaté | The address now shows a casino page | Gone |
| Smith & Cult, Born Pretty, PUPA, Masura | Custom sites without a product list we know; not looked into further | New connector, not worth it now |

### Small makers

| Shop | Products | Class |
|---|---|---|
| PI Colors | 330 | Existing connector (#1061) |
| Jen & Berries | 329 | Existing connector (#1063) |
| Lurid Lacquer | 297 | Existing connector (#1062) |
| BCB Lacquers | 209 | Existing connector (#1065) |
| Arcana Lacquer | 134 | Existing connector (#1067) |
| Lumen | 112 | Existing connector (#1068) |
| Raven Lacquer 59, Jior Couture 45 (Big Cartel), Envy Lacquer 43, Haunted Polish 39, MJ Lacquer 18 | | Existing connector; small, not built yet |
| Cosmic Polish | 126 | Permission: content may not be used without written consent |
| All Mixed Up, Beaux Rêves, Broken Pixel, DRK Nails, Monarch | not read | Permission: Shopify scraping clause |
| Color4Nails (shop), Femme Fatale | not read | Refused: Cloudflare check |
| Fair Maiden | not read | Refused: robots.txt |
| Baroness X, Bluebird, Hearts & Promises, Pinnacle, Tonic | not read | Closed: password page |
| Girly Bits | not read | Down for maintenance (503) |
| Polished For Days, Wildflower (Wix), 1422 Designs (Squarespace), Off the Hook, Powder Perfect | not counted | New connector (Wix, Squarespace or custom); a handful of small shops, not worth it now |
| Ahmya, Cadillacquer, Cameo Colours, Chamaeleon, Danglefoot, Elevation, Ever After, Fancy Gloss, Glitter Gal, I Scream Nails, Literary, Lollipop Posse, LynBDesigns, Moth & Moon, Phoenix, Sassy Cats, Supermoon and others | none | No answer at the guessed address |

For six of the shops marked "existing connector" the Shopify terms page is missing or says nothing about reading the site, and
for Jessica no terms page was found. "No clause found" is not a store's OK: every new source is registered disabled and pending,
and the owner turns it on in the admin Sources tab.
