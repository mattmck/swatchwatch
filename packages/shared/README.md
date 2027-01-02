# Shared Types — `packages/shared`

Shared TypeScript type definitions used across the monorepo. Published as `swatchwatch-shared` in the npm workspace.

## Usage

```ts
import type { Polish, PolishFinish, PolishCreateRequest } from "swatchwatch-shared";
```

The package is automatically linked via npm workspaces — no publishing required.

## Types

### `types/polish.ts`

| Type | Description |
|------|-------------|
| `Polish` | Full polish entity (id, userId, brand, name, independent hex fields, swatch image, optional `sourceImageUrls` gallery, reserved `nailImageUrl` (not populated; see `NailPhoto`), legacy `finish`, multi-finish `finishes`, tags, timestamps, etc.). Detected-hex provenance (migration 20261017024958000_shade-detected-hex-provenance): `detectedHexConfidence` (0–1), `detectedHexMethod` (`vision-direct`, `palette-pick`, `region-crop`, `ensemble`, `client-supplied`, …), `detectedHexModel` (deployment), `detectedHexPromptVersion`, `detectedHexAt`, and `hexAgreement` (OKLAB distance vendorHex ↔ detectedHex, null unless both exist). Inventory status (#261, migration 20261017061336791_inventory-status): `ownSubmitted` (true only for the caller's own private `user_submitted` shade; its creator may still edit brand, name, finishes and color, #224; a rename keeps the shade id, or answers `409` `ShadeIdentityTakenResponse` on a collision), `status` (`PolishStatus`, null for catalog-only rows), derived `isUntried` (an owned color polish or topper with no `triedAt`, see `isUntriedInventory`), `triedAt`, `lastWornAt`, `wearCount`, `purchasePrice`, `purchaseCurrency`. The user's own `size`, `purchaseDate`, `expirationDate`, `rating`, `notes` and `tags` are null when not set or cleared. `colorFamily` (`ColorFamily \| null`, the generated `shade.color_family`; see `color/color-family.ts`). Optional `buyUrl` (#267): the brand's product page from the stored source product URL, validated server-side (absolute http/https, no credentials), absent when none is stored. Optional `buyPrice` (major units) / `buyCurrency` (ISO 4217) / `buyPriceSeenAt` (ISO): the brand's list price for that same product as last fetched, present only together, never the user's `purchasePrice`. `productCategory` (#349, `ProductCategory`; missing = `color`). `colorDistance` (OKLAB distance to the nearest `nearHex` target, only on `GET /api/polishes?nearHex=` rows; null without a usable display hex). `PolishFilters.categories`, `CatalogSearchResult.productCategory` and `CatalogShadeDetail.productCategory` carry the category too |
| `resolveDisplayHex(polish)` | Display hex with the blind precedence vendor > detected > name (unchanged; used by the web app) |
| `HexReviewItem` / `HexReviewResponse` / `HexReviewSort` | Admin hex-review queue payload (`GET /api/polishes-admin/hex-review`): hexes, provenance, agreement, display hex/source, `flagged`; sorted by `agreement` or `confidence` |
| `PolishFinish` | Built-in finish name, derived as `(typeof CANONICAL_FINISHES)[number]` |
| `FinishName` | `PolishFinish \| (string & {})` — any finish name on API-facing fields (`Polish.finishes`, request `finish`/`finishes`); admits runtime names from admin-managed `finish_type` rows while keeping autocomplete for built-ins |
| `resolvePolishFinishes(polish)` | Finishes as stored, for forms and requests: `finishes` when non-empty, else `[finish]` (backward compatible) |
| `resolveShownOwnFinishes(polish)` | The polish's own finishes as shown: the same without a shop's list stored as one ("all-products", #1132) |
| `resolveShownFinishes(polish)` | What to show: `{ finishes, guessed }`, the polish's own finishes (`resolveShownOwnFinishes`), else `detectedFinishes` (read from the photo by the AI) with `guessed: true`. Forms keep using `resolvePolishFinishes`, so a guess is never saved |
| `polishHasFinish(polish, finish)` | Case-insensitive membership check over `resolveShownFinishes` |
| `PolishCreateRequest` | Required + optional fields for creating a polish (no id/userId/timestamps); accepts `finishes` (replace) and legacy `finish`, plus inventory `status`, `triedAt`, `purchasePrice`, `purchaseCurrency` (`null` clears the last three), `rating` and `purchaseDate` (`null` clears them on update), `storagePlaceId` (`null` for none; also on update, #1117), and create-only `barcode` / `barcodeFormat` (a Rapid Add scan remembered on the shade for the caller, #21) and optional `captureId` (the capture session this save came from, also on update; must be the caller's own; its outcome is recorded from the saved status) |
| `PolishUpdateRequest` | `Partial<PolishCreateRequest>` (the id is the route param) plus `expected` (`PolishExpectation`: write only while the polish is as it was read), `undoAdd` and `quantityTyped`; `rating` / `purchaseDate` `null` clears the value |
| `PolishDeleteRequest` / `PolishDeleteResponse` / `PolishChangedResponse` / `PolishHasDetailsResponse` | The optional body of `DELETE` (`offWishlist`, `confirmed`, `expected`) and its answer, with the polish as it is now for `offWishlist`; 409 `polish_changed` with the polish as it is (`expected` no longer held); 409 `polish_has_details` of a `DELETE` without `confirmed`, with `details` (`PolishDetailKind`, `POLISH_DETAIL_KINDS`) (#1039) |
| `PolishSaved` / `PolishCreateResponse` | What `POST /api/polishes` did: `as` (`"catalog" \| "private"`), `alreadyHeld`, `anotherBottle` (its count went up) and `movedFrom` (the list it was on, when the save moved it); the response is the `Polish` plus `saved` |
| `HeldPolishResponse` | `GET /api/polishes-held`: `{ polish: Polish \| null }`, the polish on the caller's list that an add by this brand and name would take (#1127) |
| `ShadeIdentityTakenResponse` | `409` body of `PUT /api/polishes/{id}` when renaming the caller's own private shade (`Polish.ownSubmitted`) to a brand + name another visible shade already has (`error`, `code: "shade_identity_taken"`, `existingShadeId`); nothing was changed |
| `PolishListResponse` | Paginated list: `{ polishes, total, page, pageSize }` |
| `PolishIdsResponse`, `POLISH_IDS_MAX` | `GET /api/polishes/ids`: `{ ids, total }` of everything the list's filters find, at most 5,000 ids (#1134) |
| `PolishFilters` | Query params: brand/finish/finishes/color/tags/search plus scope/availability (`not-owned` = everything the caller could add)/tone, `gap` (one gap map cell, `?gap=reds:dark`), `status` (`PolishStatus[]`), `untried`, `families` (`?family=`, any-of color families), `place` (a storage place's id or `none`, #1117), `nearHex` (rank by OKLAB distance to the nearest of up to 24 hexes, replaces sort), `within` (with `nearHex`: nothing further away than this), sort, and pagination |
| `Brand` | Canonical brand entity (`brand_id`, `name_canonical`) |
| `Shade` | Canonical shade entity (`shade_id`, `brand_id`, `shade_name_canonical`, `finish`, `finishes`, `collection`, hex columns, `detected_hex_*` provenance, `hex_agreement`, etc.) |
| `CatalogSearchResult` | Single search hit: shade with brand name, `finish`/`finishes`, `colorFamily`, similarity score, and optional `buyUrl` plus `buyPrice` / `buyCurrency` / `buyPriceSeenAt` (see `Polish.buyUrl`, `Polish.buyPrice`) |
| `CatalogColor` | One color of the catalog's chart: `{ hex, finishes }`, nothing that names the polish |
| `CatalogStatsResponse` | Catalog totals and color sample for the landing page: `{ brands, shades, colors }` |
| `CatalogSearchResponse` | Search response: `{ results, query, total }` |
| `CatalogShadeDetail` | Full shade detail with brand info, aliases, and optional `buyUrl` plus `buyPrice` / `buyCurrency` / `buyPriceSeenAt` (see `Polish.buyUrl`, `Polish.buyPrice`) |

**Note:** All frontend pages now use the live API. The mock-data.ts file is no longer used.

### `types/hex-label.ts`

Admin Hex Labeling tool (admin console tab, routes `/api/hex-labels-admin/*`): hand-picked ground-truth hexes stored as `color_training_sample` rows with `source_type = 'manual'` (migration 20261017170047543_hex-ground-truth-labels) and exported by `npm run eval:hex:populate` as `manual` eval cases.

| Type | Description |
|------|-------------|
| `HexLabelSampleMethod` | How the hex was picked: `canvas` (averaged canvas sample), `eyedropper` (native `EyeDropper` API), `manual` (typed) |
| `HEX_LABEL_SAMPLE_SIZES` / `HexLabelSampleSize` | Averaging window sizes the canvas eyedropper offers: `1`, `3`, `5`, `9` px per side |
| `HexLabelSamplePoint` | Where a canvas sample was taken: `x`/`y` normalized 0..1 to the natural image size, `size`, `imageWidth`, `imageHeight` |
| `HexLabelImage` | A catalog product image of a shade: `imageId`, signed proxy `url`, `swatchType`, vendor `sourceUrl` (from `source_image_url`, null when unknown), `isPrimary` |
| `HexLabel` | A saved manual label: `trainingSampleId`, `shadeId`, `hex` (null only when `unreliable`), `unreliable`, `imageId`, `note`, `method`, `samplePoint`, `extraColor` (second color of a thermal, `HexLabelExtraColor`), `labeledByUserId`, `labeledAt` |
| `HexLabelVendorText` | What a store says about a shade: `sourceName`, `descriptionText` (plain text, nullable), `descriptors` (product type, options, tags) |
| `HexLabelQueueItem` | One queued shade: brand/name/finishes, `finishesSource`, `productCategory` / `productCategorySource`, `vendorHex`/`detectedHex`/`nameHex`, `hexAgreement`, detection confidence/method, `flagged` (agreement > MEDIUM), `images`, `vendorText` (nullable), current `label`, vendor hex provenance `vendorHexSource` / `promotedLabelId` / `vendorHexPrevious` (#321), and `extraColor` (`ShadeExtraColor`: the second color users see, when it was set and checked, and by whom) |
| `HexLabelQueueFilters` | `GET /api/hex-labels-admin/queue` query: `brand`, `disagreeOnly`, `showLabeled`, `includeWithoutImages`, `cursor`, `pageSize` |
| `HexLabelQueueResponse` | `{ items, nextCursor, total, labeled, pageSize, disagreementThreshold }` (`total`/`labeled` drive the progress bar) |
| `HexLabelRequest` | `POST /api/hex-labels-admin/labels` body: `shadeId`, `hex` (`#RRGGBB`, required unless `unreliable`), `imageId`, `unreliable`, `note`, `method`, `samplePoint`, `extraColor` (left out = keep the saved one, `null` = none) |
| `HexLabelSaveResponse` | `{ label, previous }`; `previous` is the label the save replaced (the client restores it to undo) |
| `HexLabelDeleteResponse` | `{ deleted }` from `DELETE /api/hex-labels-admin/labels/{id}` |
| `VENDOR_HEX_SOURCES` / `VendorHexSource` | `shade.vendor_hex_source` (#321): `vendor` (vendor/catalog data) or `manual_label` (an admin promoted the shade's manual label or typed the color in shade review, #1158; ingestion never overwrites it) or `user` (picked by the user who made the polish). Admin-only |
| `FINISHES_SOURCES` / `FinishesSource` | `shade.finishes_source`: `rule` (ingestion / backfills) or `admin` (set in the Hex Labeling tool; ingestion never changes it). Admin-only |
| `SHADE_FINISHES_MAX` | Most finishes an admin can set on one shade (8) |
| `ShadeFinishesUpdateRequest` / `ShadeFinishesUpdateResponse` | `PUT /api/shades-admin/{shadeId}/finishes`: `{ finishes }` in; `{ shadeId, finishes, finishesSource, changed }` out |
| `HexLabelPromoteResponse` | `{ shadeId, vendorHex, vendorHexSource, promotedLabelId, vendorHexPrevious, extraColor, changed }` from `POST`/`DELETE /api/hex-labels-admin/labels/{id}/promote` and `DELETE /api/hex-labels-admin/shades/{shadeId}/promotion` |
| `THERMAL_LABEL_STATES` / `ThermalLabelState`, `ThermalLabelItem`, `ThermalLabelListResponse`, `ThermalCheckRequest`, `ThermalColorsResponse` | The admin's lists of thermals (#1070): `todo`, `no-picture`, `labeled`, with counts; the pair of colors called right; and the answer of saving, removing or undoing them, with its `undoId` |

### `types/inventory.ts`

Inventory status model (#261). Every `user_inventory_item` row has one status; "untried" is **derived**, never stored.

| Export | Description |
|--------|-------------|
| `POLISH_STATUSES` | `["owned", "wishlist", "destash", "archived"]` — kept equal to the migration's CHECK constraint by `packages/functions/tests/inventory-status.unit.test.cjs` |
| `PolishStatus` | `(typeof POLISH_STATUSES)[number]` |
| `isPolishStatus(value)` | Exact (case-sensitive) type guard |
| `isOwnedStatus(status)` | `status === "owned"` — the single definition of "in the collection" (filters, dashboard, gaps, photo matching) |
| `isUntriedInventory({ status, triedAt, productCategory })` | The one "untried" rule (#1003): an owned color polish or topper that was never tried; the SQL behind `Polish.isUntried` mirrors it |
| `ARCHIVE_REASONS` / `ArchiveReason` / `ARCHIVE_REASON_LABELS` / `isArchiveReason(value)` | Why a polish was archived (D5c): `used_up` ("Used up") or `decluttered` ("Gave away"); sent as `archiveReason` and stored as the `inventory_event.event_type` |
| `PolishExpectation` / `expectationOf(polish)` | How a polish was when the client read it (`status`, `null` for no list, `quantity?`, `updatedAt?`): the condition of a write (#1039) |

### `types/storage-place.ts` and `storage-places.ts` (which bin a polish lives in, #1117)

| Export | What it is |
|---|---|
| `StoragePlaceRef` (`Polish.storagePlace`), `StoragePlace`, `StoragePlacesResponse` | A place on a polish, with its count, and `GET /api/storage-places` |
| `StoragePlaceCreateRequest`, `StoragePlaceRenameRequest`, `StoragePlaceOrderRequest`, `StoragePlaceAssignRequest`, `StoragePlaceMove`; `StoragePlaceSavedResponse` (create, rename), `StoragePlaceDeleteResponse`, `StoragePlaceAssignResponse` (a new order answers `StoragePlacesResponse`) | The routes' bodies. An answer's `undo` is what the request that takes it back sends |
| `STORAGE_PLACE_ERROR_CODES`, `StoragePlaceErrorResponse` | `place_name_taken`, `too_many_places`, `place_not_found` |
| `STORAGE_PLACE_NAME_MAX_LENGTH` (40), `STORAGE_PLACES_MAX` (100), `STORAGE_ASSIGN_MAX` (250), `STORAGE_UNDO_DELETE_MAX` (5000) | The limits |
| `PLACED_STATUSES`, `canHavePlace(status)`, `placeOfPolish(polish)` | Only an `owned` or `destash` polish shows a place |
| `parseStoragePlaceName`, `isSamePlaceName`, `findPlaceByName`, `suggestPlaceName` | A name as it is stored, whether two are the same place, and "Bin 4" after "Bin 3" |
| `placeNameCount(value)` | "35 of 40 characters" under the name field once the limit is near, and how many are too many (#1134) |
| `moveInOrder`, `moveToTop`, `sortPlacesByName(places, locale?)`, `completeOrder`, `parsePlaceFilter`, `NO_PLACE` | The order of the places ("Bin 2" before "Bin 10") and the `place=` filter |
| `searchPlaces(places, typed)`, `PLACE_SEARCH_ABOVE` (8), `lastUsedFirst(places, id)` | Choosing one of many: a part of the name whatever its case and accents, and the one used last first (#1134) |
| `livesInText`, `movedMessage`, `moveUndoneMessage`, `deletePlaceQuestion`, `placeDeletedMessage` | What both apps say |
| `placedElsewhere(statuses, there, listed)`, `moreElsewhereText`, `allElsewhereMessage` | How many polishes of a place a list of only owned or only Destash polishes leaves out, and the words for it |

### `selection.ts` (select mode on a list, #1117)

`Selection` with `emptySelection(max)`, `toggleSelected`, `togglePageSelected`, `pageSelectionState`, `isSelected`, `isSelectionFull`, `selectionText` and `selectionClearedText`. For the whole list and not only its page (#1134): `selectAllOffer(selection, pageIds, total)` (what to offer once the page is ticked, and the sentence when the list is longer than `max`), `addToSelection`, `selectOnly`, `selectedAllText`, and `wholeListOverflow(selection, ids)` with `wholeListOverflowOffer` for a list that does not fit beside what is ticked elsewhere. Pure, and it knows nothing about what is done with the ticked rows.

### `types/manicure.ts`

Mani log (#269): `/api/manicures` payloads. Logging, editing or deleting a manicure recomputes `wearCount` / `lastWornAt` (and fills an empty `triedAt`) on the caller's inventory rows for its polishes.

| Export | Description |
|--------|-------------|
| `MANICURE_POLISH_ROLES` / `ManicurePolishRole` | `["base", "color", "accent", "topper", "other"]` — kept equal to the migration's CHECK constraint by `packages/functions/tests/manicures.unit.test.cjs` |
| `isManicurePolishRole(value)` | Exact (case-sensitive) type guard |
| `DEFAULT_MANICURE_POLISH_ROLE` | `color` — used when a request omits `role` |
| `MAX_MANICURE_POLISHES` (20), `MAX_MANICURE_NOTES_LENGTH` (2000) | Request limits shared by the API and the web form |
| `canLogAsWorn(polish)` / `LoggablePolish` | The one rule for what can be logged as worn (#990), used by the API and the web: owned (`status = 'owned'`) and not an accessory |
| `Manicure` | `{ id, wornOn (YYYY-MM-DD), notes, photoImageId, photoUrl (owner-scoped v3 or null), polishes, look? (`ManicureLook { key, name }`, the look it was logged from, name up to `MAX_MANICURE_LOOK_NAME_LENGTH`), createdAt, updatedAt }` |
| `ManicurePolish` | One polish in a manicure: `shadeId`, the caller's current `inventoryItemId` (null after removal), `role`, `position`, `brand`, `name`, `vendorHex` / `detectedHex` / `nameHex` |
| `ManicurePolishInput` | Request polish reference: `shadeId` or `inventoryItemId` (caller's inventory only) + optional `role` |
| `ManicureCreateRequest` / `ManicureUpdateRequest` | Create (`polishes` required, `wornOn` defaults to today UTC) / partial update (`polishes` replaces the list; `null` clears `notes` / `photoImageId`). Create takes an optional `clientRequestId` (UUID, one per mani): a repeat answers with the first mani, and an optional `look` |
| `buildWearHistory()` / `wearHistoryTitle()` / `WEAR_HISTORY_PREVIEW_COUNT` | pure helpers for the polish detail "Worn N times" panel (web and mobile): `WearHistoryEntry[]` newest first from `GET /api/manicures?shadeId=` rows |
| `ManicureWearStat` | `{ shadeId, inventoryItemId, wearCount, lastWornAt, triedAt }` after a write |
| `ManicurePhotoResponse` | `PUT /api/manicures/{id}/photo` response (#327): `{ manicureId, photoImageId (the new image_asset id), photoUrl (owner-scoped v3 or null) }`; the request body is a `NailPhotoUploadRequest` |
| `ManicureMutationResponse` / `ManicureDeleteResponse` | Create/update response (`Manicure` + `wearStats`; `alreadyLogged: true` when a create was a repeat) / delete response (`{ message, id, wearStats }`) |
| `ManicureListResponse` / `ManicureFilters` | `{ manicures, total, page, pageSize }` / `from`, `to`, `shadeId`, `page`, `pageSize` (max 200) |

### `types/polish-import.ts` (CSV import API, #263)

| Type | Description |
|------|-------------|
| `PolishImportCreateRequest` | `POST /api/polish-imports` body: `{ csv, fileName?, mapping?, headerRowIndex? }` |
| `PolishImportSession` | Session: `id`, `fileName`, `status` (`review \| committed`), `delimiter`, `headers`, `headerRowIndex`, `mapping`, `rows`, `counts`, `createdAt`, `expiresAt`, `committedAt`, `result` |
| `PolishImportRow` | One sheet row: `rowNumber` (1-based file line, the row key), `values`, `matchState`, `confidence`, `candidates`, `action`, `shadeId`, `createTarget` (the existing polish `create` would end on, with what the caller has of it; `null` for a new shade, #1041), `statusChoice` / `archiveReason` (quantity-0 rows, D5b), `warnings`, `errors`, and after commit `outcome` / `outcomeMessage` |
| `PolishImportRowValues` | Parsed cells: `brand`, `name`, canonical `finishes`, optional `quantity`, `purchasePrice`, `purchaseCurrency`, `purchaseDate` (`YYYY-MM-DD`), `status`, `tried`, `triedOn`, `notes` |
| `PolishImportCandidate` | Catalog candidate: `shadeId`, `brand`, `name`, `finishes`, display `hex`, `confidence` (0–1), `inCollection`, `held` (the list and count the caller has of it, `null` for none), `userSubmitted`, `exactMatch` |
| `PolishImportMatchState` | `matched \| ambiguous \| unmatched \| invalid` |
| `PolishImportAction` | `match \| create \| skip \| pending` (pending rows are skipped on commit) |
| `PolishImportDecision` / `PolishImportDecisionsRequest` | Review decisions `{ rowNumber, action?, shadeId?, statusChoice?, archiveReason? }` (at least one of `action` / `statusChoice`) for `PATCH /api/polish-imports/{id}` and commit |
| `PolishImportStatusChoice` | `wishlist \| archived` — review choice for a quantity-0 row without a status cell (stored on the row as `statusChoice` + `archiveReason`); `importRowNeedsStatus(values)` (in `import/polish-import.ts`) tells which rows need one |
| `PolishImportCommitResult` / `PolishImportCommitResponse` | `{ created, updated, skipped, failed, shadesCreated }`; response adds the session and `alreadyCommitted` |
| `PolishImportCounts`, `PolishImportRowOutcome`, `PolishImportSessionStatus` | Supporting unions/counters |

### `import/` (CSV parsing + header detection, shared by web and API)

| Export | Description |
|--------|-------------|
| `parseCsv(text, { delimiter?, maxRecords? })` | RFC 4180-style parser: BOM, quoted fields with `""`, embedded delimiters/newlines, CRLF/LF/CR, Excel `sep=` line, blank records dropped; returns `records`, per-record `lineNumbers`, `delimiter`, `unterminatedQuote`, `truncated` |
| `detectCsvDelimiter(text)` | Picks `,` `;` tab or `\|` by per-line consistency outside quotes |
| `POLISH_IMPORT_FIELDS` / `PolishImportField` / `POLISH_IMPORT_FIELD_LABELS` | `brand, name, finish, quantity, price, currency, purchaseDate, status, tried, notes` |
| `PolishImportColumnMapping` | Field → 0-based column index |
| `detectPolishImportHeader(records)` | Finds the header row in the first 10 records and maps it (case/space/punctuation-insensitive synonyms, camelCase, the collection export's headers; `id`/`hex`/`family` columns ignored); `confident` when brand + name are strong matches |
| `matchImportHeader`, `mapImportHeaderRow`, `normalizeImportHeader`, `validateImportMapping` | Building blocks / mapping validation |
| `parseImportQuantity`, `parseImportPrice`, `parseImportCurrency`, `parseImportDate` (+ `detectImportDateOrder`), `parseImportStatus`, `parseImportTried`, `splitImportFinishes`, `stripFormulaGuard`, `cleanImportText`, `importMatchKey` | Cell parsers (each returns `{ value?, error? }`) and normalization helpers |
| `POLISH_IMPORT_MAX_BYTES` (1 MB), `POLISH_IMPORT_MAX_ROWS` (1000), `POLISH_IMPORT_MAX_COLUMNS` (100), `POLISH_IMPORT_MAX_NOTES_LENGTH`, `POLISH_IMPORT_MAX_NAME_LENGTH` | Limits enforced by the API and pre-checked by the web |

### `types/collection-export.ts`

Collection export (#264), `GET /api/polishes/export`.

| Export | Description |
|--------|-------------|
| `POLISH_CSV_COLUMNS` | The CSV column contract shared with the CSV import (#263): `{ key, header, importField }[]` in file order. Round-trip columns first (`Brand`→`brand`, `Shade name`→`name`, `Finishes`→`finish`, `Quantity`→`quantity`, `Status`→`status`, `Date tried`→`tried`, `Purchase price`→`price`, `Currency`→`currency`, `Purchase date`→`purchaseDate`, `Notes`→`notes`; each header is one the importer recognizes as a strong synonym), then export-only extras with `importField: null` (`Display hex`, `Collection`, `Rating`, `Tags`, `Size`, `Expiration date`, `Last worn`, `Wear count`, `Shade ID`, `Item ID`, `Created at`, `Updated at`, `Product category` (#349), `Other colors` (#1070), `Place` (#1117); new ones go last so earlier columns keep their positions) |
| `POLISH_CSV_HEADERS` | Header row (`POLISH_CSV_COLUMNS[].header`) |
| `PolishCsvColumn` / `PolishCsvColumnKey` / `PolishCsvImportField` | Column shape, column keys, and the importer field names a column can feed |
| `POLISH_CSV_LIST_SEPARATOR` | `", "` — joins `Finishes` and `Tags` cells |
| `COLLECTION_EXPORT_VERSION` | `1` — JSON envelope version; bump when a field is removed or changes meaning |
| `COLLECTION_EXPORT_FORMATS` / `CollectionExportFormat` / `isCollectionExportFormat()` | `"csv" \| "json"` |
| `CollectionExportItem` | One exported inventory row: a `Polish` subset (`inventoryItemId`, `shadeId`, `brand`, `name`, `color`, `finishes`, `collection`, `quantity`, `status`, `isUntried`, `triedAt`, `lastWornAt`, `wearCount`, `purchasePrice`, `purchaseCurrency`, `purchaseDate`, `expirationDate`, `size`, `rating`, `notes`, `tags`, the three hexes, `createdAt`, `updatedAt`) plus `displayHex` and `place` (the name, or null); no image URLs |
| `CollectionExport` | JSON envelope `{ version: 1, exportedAt, statusFilter, itemCount, items }` |
| `collectionExportFilename(format, at?)` | `swatchwatch-collection-YYYY-MM-DD.<format>` (UTC date) |

### `types/stats.ts`

Collection stats (#271): the `GET /api/stats/collection` payload behind the dashboard panels. Money is never summed across currencies — every amount sits in a per-currency group (`currency: null` = price saved without one).

| Export | Description |
|--------|-------------|
| `COLLECTION_STATS_TOP_BRANDS` (8), `COLLECTION_STATS_MONTHS` (12), `COLLECTION_STATS_MOST_WORN` (10), `COLLECTION_STATS_COST_PER_WEAR_LIST` (5) | List sizes used by the API |
| `SPEND_STATUSES` | `["owned", "destash", "archived"]` — statuses whose purchase price counts as spend (a wishlist price is a target, not money spent) |
| `CollectionStatsResponse` | `{ generatedAt, totals: { byStatus, total }, untried: { owned, untried, percent \| null }, wornVsWaiting: { worn, waiting }, spend, mostWorn, costPerWear: { currencies, pricedUnwornCount }, wishlist }`. `totals` count every row; `untried` and everything about wear count color polishes and toppers |
| `OwnedSummaryStats`, `OwnedSummaryRow`, `summarizeOwned(rows)` (`stats/owned-summary.ts`) | What the dashboard shows of the owned polishes: count, brands, rating, finishes, color families, colors. The API runs it over the collection (`CollectionStatsResponse.owned`), the web over one that is fully loaded |
| `WishlistValueStats` | `{ count, listPrices: ListPriceTotals }` — every wishlist row the polishes list shows and its brand list prices summed per currency (`sumListPrices`, unpriced counted) |
| `CollectionSpendStats` | `{ currencies: CurrencySpend[], months (YYYY-MM, oldest first), pricedCount, unpricedCount }` |
| `CurrencySpend` | One currency: `currency`, all-time `total` / `itemCount`, `byBrand` (top N + one "Other"), `byMonth` (zero-filled) |
| `SpendByBrandEntry` / `SpendByMonthEntry` | `{ brand, isOther, brandCount, total, itemCount }` / `{ month, total, itemCount, estimatedDateCount }` (`estimatedDateCount` = rows bucketed by `createdAt` because they have no purchase date) |
| `CollectionStatsShade` | Shared entry fields: `inventoryItemId`, `shadeId` (null for a SKU-only row), `brand`, `name`, `vendorHex`, `detectedHex`, `nameHex` |
| `MostWornEntry` | `CollectionStatsShade` + `status`, `wearCount`, `lastWornAt` |
| `CostPerWearEntry` / `CostPerWearCurrency` | `CollectionStatsShade` + `price`, `wearCount`, `costPerWear` / `{ currency, wornCount, pricedUnwornCount, best, worst }` (`worst` never repeats a `best` item) |

### `constants/finishes.ts`

| Export | Description |
|--------|-------------|
| `FINISH_FAMILIES`, `FinishFamily`, `isFinishFamily(value)` | Dupe-grading finish families (#320): `solid`, `shimmer`, `holo`, `glitter`, `matte`, `thermal`, `glow` — the values `finish_type.family` allows (DB CHECK kept equal by `packages/functions/tests/finish-family.unit.test.cjs`) |
| `CANONICAL_FINISHES` | Built-in seeded default finishes — typing + offline fallback, not the runtime authority (`creme`, `sheer`, `jelly`, `shimmer`, `metallic`, `glitter`, `holographic`, `duochrome`, `multichrome`, `flake`, `matte`, `topper`, `magnetic`, `thermal`, `crelly`, `glow`, `other`) in `finish_type.sort_order` order |
| `isCanonicalFinish(value)` | Type guard for exact BUILT-IN names (unaware of finish types added at runtime) |

**Multi-finish contract (#43):** `finishes` is the source of truth for display/filtering; `finish` is the legacy single value kept populated for older consumers (it is the shade's identity key in the DB). At runtime the admin-managed `finish_type` table decides *which* finishes are valid; `CANONICAL_FINISHES` is only the built-in seeded defaults (used for typing and as the fallback when the DB is unavailable) and is kept equal to the seeded `finish_type` rows by `packages/functions/tests/finishes.unit.test.cjs`. Alias spellings (`holo`, `cream`, `flakie`, …) are not listed here — they live in the DB-backed `finish_normalization` table (see `packages/functions/README.md`).

### `constants/outbound-links.ts`

| Export | Description |
|--------|-------------|
| `OUTBOUND_LINK_TARGET` | `"_blank"` — outbound "Buy from brand" links open in a new tab |
| `OUTBOUND_LINK_REL` | `"noopener noreferrer nofollow"` — required `rel` for every outbound buy link (no `window.opener`, no referrer, no endorsement) |
| `safeOutboundUrl(value)` | Normalized absolute http/https URL without credentials, or `null`; clients re-check `buyUrl` with it before rendering or opening a link |

### `constants/image-variants.ts`

| Export | Description |
|--------|-------------|
| `IMAGE_VARIANT_SIZES` | `[64, 128, 256, 512]` — square WebP thumbnails pre-generated next to every catalog image blob at ingest (`<blob>.c<n>.w<size>.webp`; studio shots cropped around the product, other photos center-cropped); the image proxy serves matching `?w=&h=&fit=cover&fm=webp` requests from them |
| `ImageVariantSize` | Union of the ladder sizes |
| `IMAGE_VARIANT_QUALITY` | `72` — WebP quality of every variant (the proxy's default `q`) |
| `snapImageVariantSize(size)` | Smallest ladder size ≥ `size`, or `null` above 512 |

### `constants/design-tokens.ts` (generated)

Generated from `scripts/mobile-theme.css` (the mobile app's pinned colors) by `npm run sync:design-tokens` (don't edit; CI checks it with `--check`). Hex values for clients that can't use the web's `oklch()` CSS variables (the Expo app).

| Export | Description |
|--------|-------------|
| `ThemeColorTokens` | Semantic colors with the shadcn/ui names: `background`, `foreground`, `card`, `primary`, `secondary`, `muted`, `accent` (+ `*Foreground`), `destructive`, `border`, `input`, `ring` |
| `LIGHT_THEME_COLORS` / `DARK_THEME_COLORS` | The `:root` / `.dark` palettes (`#rrggbb`, or `#rrggbbaa` where the CSS has alpha) |
| `THEME_COLORS` | `{ light, dark }` keyed by `ThemeColorScheme` |
| `BRAND_COLOR_TOKENS` | The `--brand-*` palette (equal to `swatchWatchBrandPalette`) |

### `barcode/gtin.ts`

Retail barcode validation for Rapid Add scanners (same rules as the web's `lib/barcode-scan.ts`, used by the mobile app). The capture API looks GTINs up exactly as printed.

| Export | Description |
|--------|-------------|
| `RetailBarcodeFormat`, `RETAIL_BARCODE_FORMATS` | `ean_13`, `upc_a`, `ean_8`, `upc_e` (preference order) |
| `normalizeBarcodeFormat(format)` | Decoder spellings (`ean13`, `EAN_13`, `EAN13`) → ours, or `null` |
| `hasValidGtinCheckDigit(digits)` | GS1 mod-10 check for GTIN-8/12/13/14 |
| `expandUpcE(upcE)` | 8-digit UPC-E → 12-digit UPC-A, or `null` |
| `normalizeScannedBarcode({ rawValue, format })` | Validated `NormalizedBarcode` (`{ gtin, format }`, digits as printed) or `null` |

### `constants/product-categories.ts` (#349, decision D23)

| Export | Description |
|--------|-------------|
| `PRODUCT_CATEGORIES`, `ProductCategory`, `isProductCategory(value)` | `color`, `topper`, `top_coat`, `base_coat`, `treatment`, `accessory` (`shade.product_category`; a test keeps the migration CHECK equal) |
| `PRODUCT_CATEGORY_SOURCES`, `ProductCategorySource` | `rule` (classifier) or `admin` (sticky override) |
| `PRODUCT_CATEGORY_LABELS` | Display labels |
| `resolveProductCategory(value)` | The category, or `color` for a missing/unknown value (older API responses) |
| `WEAR_CATEGORIES`, `countsForWear(category)` | `color` and `topper`: the categories the untried and wear numbers count (#1003) |
| `isCoatOrTreatment(category)` | True for top/base coats and treatments (spend-only in stats) |
| `areDupeComparableCategories(a, b)` | Dupe rule: color ↔ color and topper ↔ topper only |
| `manicureRoleForCategory(category)` | Mani-log role prefill: color → `color`, topper/top coat → `topper`, base coat/treatment → `base`, accessory → null |

### `types/product-category.ts`

| Type | Description |
|------|-------------|
| `ProductCategoryBackfillRequest`, `ProductCategoryBackfillReport` | `POST /api/shades-admin/product-category/backfill` body and report (counts per category / source / data source, transitions, category changes, admin disagreements, categories kept for lack of a listing (`unlistedDisagreements`), excluded, `restored` and held accessories, toppers by tag only, suspicious topper hexes, `runId`, `applied`) |
| `ProductCategoryReportShade`, `ProductCategoryChangeItem`, `HeldAccessoryItem`, `TopperHexCandidate` | Report rows |
| `ShadeProductCategoryUpdateRequest`, `ShadeProductCategoryUpdateResponse` | `PUT /api/shades-admin/{id}/product-category` |
| `ShadeProductCategoryItem`, `ShadeProductCategoryListResponse` | `GET /api/shades-admin/product-category` |
| `ShadeSourceProduct`, `ShadeSourceProductsResponse` | `GET /api/shades-admin/{id}/source-products`: the connector products (raw + normalized JSON) behind a shade, admin-only |

### `looks/` (Looks recommender)

| Export | Description |
|---|---|
| `recommendLooks({ polishes, catalog?, vibe, seed, count?, includeToppers?, skinTone?, templates?, templateIds?, include?, pile? })`, `canBeInLook(polish)`, `lookColorOf(polish)` (its color as a base or accent, null for a topper), `LOOK_TEMPLATES` (18 named looks), `rankTemplatesForVibe`, `vibeScore`, `DEFAULT_VIBE`, `LOOK_*_LABELS`, tuning constants (`BASE_MAX_DISTANCE`, `CATALOG_MAX_DISTANCE`, …) | The Looks rule (`looks/recommend.ts`, moved from the web's `lib/looks.ts`): pure and seeded, three diverse looks (base / accent / topper) for a vibe from owned polishes (`status === "owned"`), gaps filled from `catalog` rows; a color guessed from a name only when no measured shade fits. `templates` replaces the built-in looks (a trend set's). `templateIds` builds exactly those looks (a second pass with catalog rows). `include` is a polish every look must have (#1015). The module header documents every rule. Types `Look`, `LookStep`, `LooksResult`, `Vibe`, `LookTemplate`, … |
| `SkinTone { undertone, depth }`, `SKIN_UNDERTONES`, `SKIN_DEPTHS`, `skinToneFrom()`, `skinToneAdjustment(hex, skinTone)`, `SKIN_UNDERTONE_WEIGHT`, `SKIN_LIGHTNESS`, `SKIN_TIE_BAND` | Optional skin tone for Looks (`looks/skin-tone.ts`, types in `types/looks.ts`, also on `LookVibe.skinTone`): a soft score adjustment on base and accent candidates applied after the distance cut-offs. Cool favours blue–pink–berry and cool reds, warm favours coral–orange–gold; fair/light avoid pale low-contrast shades, tan/deep avoid dark muted ones. No skin tone changes nothing. Never part of the public share payload. |
| `lookFillQueries(looks, { includeOwned?, maxDistance? })` → `LookFillQuery[]`, `LOOK_FILL_PAGE_SIZE` | The `GET /api/polishes` requests (`LookFillQuery { key, filters: PolishFilters }`; `key` is stable for caching) that fill the looks' gaps, all ranked by the API with `nearHex`: `category=color` per color family (with `maxDistance`: per color, a black with its darker steps, any family, `within` that distance), `category=topper` for toppers (`looks/catalog-fill.ts`, #992) |
| `describeHexColor(hex)`, `wantedShade(step)` | A color in words ("pale pink", "off-white") and what to look for ("pale pink shade", "pale purple topper"), for a step with no polish, by its trend set's own name for the color when it has one (`looks/color-words.ts`) |
| `describeLook(steps)`, `stepColorWord(step)`, `stepPlacement(step)`, `stepsByPlacement(steps)`, `DescribedStep` | A look in one sentence, from the colors in it ("Light purple nails with coral tips and one pale purple accent nail, under a topper."), and where each step goes by its label: base, nail, tips, fade, cloud, topper (`looks/describe.ts`, #1015) |
| `TREND_MAX_DISTANCE`, `colorsCountedAs(hex)`, `countsAsColor(hex, target)` | Which polishes count as a color a trend set promises: within 0.055 (OKLAB), and any darker black for a black (`looks/counts-as.ts`, rule in `docs/agents/color.md`) |
| `fillLooks(first, input)` | The second pass of both clients: the same looks in the same order, gaps filled from `input.catalog` (rows can change the ranking, so running `recommendLooks` again could swap looks on screen) |
| `isEstimatedStep(step)`, `applyStepSwap(look, stepIndex, polish)`, `maniEntriesForLook`, `maniRoleForStep`, `catalogQueriesForLooks(looks, { includeOwned? })`, `shopCandidatesForStep(look, stepIndex, pool, vibe, templates?)` | Helpers around a look: swap a step's polish (steps are addressed by position, since every template has a base and two accents), owned steps as mani-log entries (`base` → `color`), the color-family / topper queries that fetch the catalog rows for the gaps, catalog shades to buy per step |
| `lookReadiness(look)` → `LookReadiness` | What the user can do with a look today: `wear` (`ready` with every color, a topper aside; `partly` with the base; `no`) and `missing`, one line on what is still to add (`looks/detail.ts`, #1015) |
| `shoppingItemsForLook`, `shoppingSubtotals`, `formatShoppingSubtotals`, `shoppingListText`, `lookShareText(look, vibe, url?)`, `applicationOrder`, `finishNotes` | Text and list helpers behind the Looks extras (`looks/detail.ts`, moved from the web's `lib/looks-detail.ts`, which re-exports them and keeps the skin-tone backdrop): the "Add missing items" list (safe buy link, brand list price, per-currency subtotals, never summed across currencies), its copyable text, the share text (link omitted when `url` is empty), and the detail drawer's finish notes and application order: the steps in the order to do them, each with its polish and the nails it goes on, for tips, a sponged gradient, nails of their own and a topper. `safeOutboundUrl` (constants/outbound-links) validates the buy link. |
| `TrendSet`, `TrendStop`, `TrendLook`, `TrendLookStyle` (`french` / `gradient` / `mix`), `MonthDay` (`{ month, day }`, the ends of a window), `Hemisphere` (`north` / `south`), `LookTrendsResponse` | "Trending now" (#999, `looks/trends/`): a dated palette (OKLAB stops named in words, finishes, looks composed from the stops, why now, `kind` season / holiday / arrivals, `source` editorial / computed, `reviewedOn`), and the payload of `GET /api/looks/trends` |
| `writtenTrendSets(date, hemisphere)`, `currentTrendSets`, `areSeasonsStale(date)`, `lastSeasonReview()`, `hemisphereOfTimeZone(tz)`, `EDITORIAL_TREND_SETS`, `HOLIDAY_TREND_SETS` | Which written sets are current (windows may wrap the new year; seasons move half a year in the south, holidays do not), and whether the seasons are out of date. How to write next season's sets: the top of `looks/trends/editorial.ts` |
| `trendLookTemplates(set)`, `templateOfLook(id, steps)`, `COMPUTED_TREND_TITLES`, `composeTrendLooks(stops)`, `trendStopHex(stop)` | A set's looks as recommender templates, the template behind a saved or shared look (built in, from a written set, or, for a computed set whose palette is gone, told from the look's style and own colors), and looks for a palette nobody composed by hand |
| `createSeededRandom(seed)`, `RandomSource` | mulberry32 PRNG used by Looks (web `pick-for-me.ts` re-exports it) |

`apps/web/src/lib/looks.ts` is a re-export shim; the vibe vocabulary and saved-look shape stay in `types/looks.ts`.

### `user-features.ts` (what a features answer means, #991)

Each app keeps the answer in its own store. The web still has its own copies of these (`user-features-store.ts`, `lib/onboarding.ts`).

| Export | Meaning |
|---|---|
| `UserFeaturesState`, `USER_FEATURES_UNKNOWN` | `{ features, answered, known, failed }`: the features and how sure they are; everything off until something is known |
| `featureGateView(state, name)` | What a feature's own screen shows: `open`, `closed` (only once that is known), `loading` or `failed` |
| `collectionReadyText({ stats, gapMap })` | The finished getting-started card's sentence, naming only features that are on |

### `onboarding.ts` (getting-started checklist rules, #372 / #109)

| Export | Meaning |
|---|---|
| `ONBOARDING_GOAL` (20), `ONBOARDING_SHOW_BELOW` (5) | Progress goal and the owned count below which the checklist shows |
| `GETTING_STARTED_STEPS` (`{ id: "import" \| "scan" \| "search", label }`) | The three ways in, fastest first; each app maps ids to its own routes (the web moves `scan` to the front, #567) |
| `onboardingProgress(ownedCount)` | `{ count, goal, percent, label }`, capped at the goal |
| `GettingStartedState`, `parseGettingStartedState`, `serializeGettingStartedState` | Persisted `{ started, dismissed, visited }`, tolerant of broken storage |
| `gettingStartedView(ownedCount, state)`, `markGettingStartedStarted`, `dismissGettingStarted`, `markStepVisited`, `gettingStartedStorageKey(userId)` | Visibility (`hidden` / `active` / `complete`) and state transitions. Web: localStorage; mobile: per-user AsyncStorage |

### `money/price-totals.ts` (brand list-price totals)

| Export | Meaning |
|---|---|
| `sumListPrices(rows)` | `{ byCurrency: [{ currency, total, count }], unpricedCount, latestSeenAt }` over rows carrying `buyPrice` / `buyCurrency` / `buyPriceSeenAt`: decimal-safe (whole minor units per `Intl` currency digits), never converted or summed across currencies, rows without a usable price are counted in `unpricedCount`, never guessed. Used by the web Looks shopping list, the wishlist value lines and the mobile wishlist views |
| `listPriceOf`, `formatListAmount`, `formatListPriceAsOf`, `formatListPriceTotals`, `formatListPriceSummary`, `formatWishlistValueLine(count, totals)` | Price validation and text: "12 polishes · $148.00 (9 priced) + €20.00 (2) · 1 without a price" |

### `matching/` (bottle text matcher: text printed on a bottle → a shade of one brand)

Pure TypeScript (Hermes-safe, no dependencies) for the apps' on-device text recognition, the web and the server resolver. Measured against Apple Vision output on the bottle eval; numbers live in `NAME_MATCH_RULES`.

| Export | Meaning |
|---|---|
| `normalizeMatchText(text)`, `levenshteinDistance(a, b)`, `editSimilarity(a, b)` | Comparison key (NFKD, lower-case, `&` → and, marks and apostrophes dropped, `a-z0-9` only) and `1 − distance / max length` (0 when either side is empty) |
| `RecognizedTextLine` (`{ text, confidence, x, y }`, centre of the box in 0–1), `TextRegion`, `DEFAULT_TEXT_REGION` (0.18–0.82), `TextPhraseOptions` (`minConfidence` 0.3, `region`, `maxJoin` 1–3), `buildTextPhrases(recognitions, options?)` | Lines of one or more recognitions → `{ phrases, tokens }`: singles, adjacent pairs (both orders) and triples (forward and reversed), joined per recognition after the confidence and centre filters |
| `MatchListEntry` (`{ shadeId, name, aliases? }`), `NameRank` (`shadeId`, `shadeIds` = every owner of the name), `rankNames(phrases, entries, options?)` | One row per distinct normalised name with its best phrase similarity, best first; non-code aliases count as extra names of the shade; a read phrase that is generic label text is not ranked (`skipStopPhrases`, default on: "NAIL POLISH" would otherwise edit-match "Nail Police") |
| `NAME_MATCH_RULES` (`minSimilarity` 0.8, `minLead` 0.25, `exactSimilarity` 0.999, `minChars` 3), `GENERIC_LABEL_NAMES`, `NameDecision`, `NameDecisionOptions` (`exactBeatsLead`, `minChars`, thresholds), `decideName(ranked, options?)`, `matchName(phrases, entries, options?)` | The decision: an exact name wins without a lead when the runner-up (another shade) is below it (`rule: "exact"`), else the top name needs 0.8 and a 0.25 lead (`rule: "lead"`); a name more than one shade carries is never decided. Generic label names (`Nail Polish`, `Top Coat`, …) can never match from text. Only `exact` identifies a shade on its own: a lead cannot tell a misread from a real shade the list lacks (leave-one-out over the catalog, 2026-11-11: 63 same-brand near-twins such as Zoya Polly/Lolly) |
| `isBrandText(phraseKey, brandKey)`, `NameRankOptions.brandNames` | `rankNames` (and `decideName` / `matchName` / `matchBottleText` options) does not rank a read phrase that is the brand's own text: the brand within a misread (`editSimilarity` ≥ 0.75) or a truncated/split fragment (≥ 3 chars, shorter, ≥ 0.8 to the brand's prefix). Pass the brand: "Starrily" misread "Starrly" would otherwise decide the shade "Stars" (a wrong match on the full-size eval). A shade named like its brand or a fragment of it cannot be identified by text; default none, behaviour unchanged |
| `shadeNameKey(name)`, `shadeNameWords(name)`, `SHADE_NAME_KEY_EXAMPLES`, `SHADE_NAME_KEY_PAIRS` | The catalog's one "same name" key (#552), mirrored by the SQL function `shade_name_key()` and the generated column `shade.name_key` (migration `20261224053903000_shade-name-key`): drop `®™©℠`, NFKD, lower-case A–Z only; a name of spaces only (any kind) gives `""`; a plain name (ASCII letters and digits, spaces and ignorable punctuation, at least one letter, accents aside) keeps `a-z0-9` with `&` → `and` and a `.` `/` `,` `:` `-` between two digits; any other name (a letter outside ASCII, a symbol such as `#` `+` `%` `♥` or an emoji, or no letter) keeps all of its characters behind `=`, spaces removed (`桜 01` → `=桜01`, `C++` → `=c++`, `<3` → `=<3`). Equal to `normalizeMatchText` for a plain name without number separators or a spelled-out `(C)` / `(R)` / `(TM)` (kept here, dropped there). `shadeNameWords` is the stricter form the name-duplicates merge job compares as well (words and their breaks: `Day Dream` ≠ `Daydream`). The examples table (`[name, key]`) and the pairs table (`[a, b, same]`) are asserted in `shade-name-key.test.ts`, listed in the migration's comment and run through both implementations by the Functions test `tests/shade-name-key.e2e.test.cjs`; change the function and the SQL together |
| `isVendorCodeAlias(alias)`, `buildVendorCodeIndex(entries)`, `findVendorCodeShades(tokens, index)`, `findPrintedGtins(tokens)` | Vendor codes (no space, a digit, 4+ characters) match by equality after normalisation; printed 12/13-digit GTINs with a valid check digit |
| `matchBottleText({ recognitions, entries, options? })` → `{ result, gtins, codeShadeIds }`, `BottleTextResult` (`matched` via `code` or `name` / `candidates` / `none`), `BottleTextCandidate`, `BottleTextOptions` | One call: a vendor code naming exactly one shade wins, else the name decision; a code and a confident name on different shades give `candidates`, never a match, and so does a name several shades carry (every owner listed). `matched` carries `rule` (`BottleTextRule`: `exact` / `lead` / `code`): only `exact` is safe to add without confirmation; treat `lead` and `code` (codes are dense, a misread code is a sibling's) as "likely, needs a second signal" |

### `color/` (OKLAB math, thresholds, hex reconciliation, color families, harmonies, Pair it)

| Export | Description |
|--------|-------------|
| `hexToOklab`, `rgbToOklab`, `oklabDistance`, `colorDistance` | OKLAB conversion and Euclidean distance (black↔white ≈ 1.0, ~0.02 ≈ one JND); shared by web and API |
| `HIGH_CONFIDENCE_MAX_DISTANCE` (0.05), `MEDIUM_CONFIDENCE_MAX_DISTANCE` (0.10), `confidenceForDistance(d)` | Distance buckets used by photo matching and vendor↔detected reconciliation (`color/thresholds.ts`) |
| `normalizeHexColor(value)` | Uppercase `#RRGGBB` or null |
| `computeHexAgreement(vendorHex, detectedHex)` | OKLAB distance rounded to 4 decimals, null unless both hexes are valid; mirrors the Postgres `hex_oklab_distance()` behind `shade.hex_agreement` |
| `photoMatchDistance(photo, polish)` | Distance of a polish from a photo's color, two `OKLab` values (`color/photo-match-distance.ts`, #1016): OKLAB, except that between two pale, nearly colorless shades a tint difference counts up to three times, coming in gradually. Not symmetric: the photo's lightness decides. Used by `POST /api/polishes/match-image` for order, grade and `distance`. `paleNeutralShare(lightness, a, b)` is how pale and colorless a pair is, 0 to 1 |
| `dupeDistance(a, b)` | How far apart two polishes look on the nail (`color/dupe-distance.ts`, #1041): OKLAB with tint counting twice (three times between pale neutrals) and lightness a quarter between near-blacks. Symmetric |
| `DUPE_STOP_GRADE` (`"high"`), `isStoppingDupe(dupe)` | The loosest grade that may interrupt an add, which the web and the Expo app both decide with |
| `DUPE_CLOSE_MAX_DISTANCE` (0.045), `DUPE_SIMILAR_MAX_DISTANCE` (0.07), `dupeColorGrade(distance)` | Limits of `high` and `medium` on `dupeDistance`, judged by eye |
| `dupeFinishes(a, b, families?)` | `{ compatibility, sameEffects }` of two finish lists for the dupe rule, as sets: effects are families without `solid`, `shimmer` only on its own, magnetic and color-shifting finishes by themselves. `finishCompatibility` goes by the first finish and is what Looks uses |
| `displayColorSource(polish)`, `knownColors(polish)`, `COLOR_SOURCE_WORDS` | Who says that a polish has its color (`color/color-source.ts`, #1039): `brand`, `checked` (an admin set it from a label, `Polish.vendorHexChecked`, #1132), `you` (picked for the user's own private polish), `user` (a user's pick in the catalog, `Polish.vendorHexPicked`), `photo` or `name`, with the words both apps use: `text` in a sentence, `label` under a square of the color |
| `ExtraColor`, `ThermalState`, `nearestDistance(polish, target)`, `twoColors(polish)`, `describeTwoColors(colors)`, `isThermal(polish)`, `THERMAL_WORDS`, `matchesWhen(role)`, `areTwoColors(a, b)`, `EXTRA_COLOR_MIN_DISTANCE` (0.05) | Polishes with two colors, today labeled thermals (#1070, `color/extra-colors.ts`): the distance to the nearer color and the state that matched, both colors as they are drawn (null when it is one), and the words for them |
| `isEstimatedDisplayHex(polish)`, `colorSearchConfidence(distance, estimated)`, `compareColorSearchRank(a, b)` | Color search on estimated hexes (`color/estimated-hex.ts`): true when the display hex is only `nameHex` (no vendor or detected hex); grade capped at low when estimated; comparator ranking measured rows before estimated ones, nearest first (the server's `?nearHex=` tiers) |
| `resolveDisplayHexDetailed(polish, { vendorHexSuspicious?, disagreementThreshold? })` | Pure reconciliation → `{ hex, source, agreement, flagged, reason }`. Keeps vendor > detected > name by default; flags `disagreement` when vendor and detected differ by more than MEDIUM; when the caller marks the vendor hex suspicious, prefers detected (and flags `vendor-suspicious` if the vendor hex still had to be used). Uses a stored `hexAgreement` when present |
| `COLOR_FAMILIES`, `ColorFamily`, `HexColorFamily`, `isColorFamily(value)` | The 15 color families (#103): `red`, `pink`, `coral`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `nude`, `brown`, `grey`, `black`, `white`, `multichrome` (`color/color-family.ts`) |
| `COLOR_FAMILY_LABELS`, `COLOR_FAMILY_SWATCH_HEX` | Display label and representative chip swatch per family (each swatch classifies into its own family; render `multichrome` as a gradient) |
| `classifyColorFamily(polish)` | Family of a shade: `multichrome` when any of `finishes`/`finish` is a color-shifting finish (`MULTICHROME_FAMILY_FINISHES`: `multichrome`, `chameleon`, `colorshift`/`color shift`/`color-shift`; `duochrome` is binned by hex), otherwise the family of `resolveDisplayHex` (vendor > detected > name); null when that hex is missing/invalid. Mirrors the Postgres `shade_color_family()` behind the generated `shade.color_family` column |
| `classifyHexColorFamily(hex)`, `classifyOklchColorFamily({ L, C, h })`, `hexToOklch(hex)`, `hasMultichromeFinish(polish)` | Building blocks: bin one hex / OKLCH triple (never `multichrome`), OKLCH conversion, finish check |
| `COLOR_FAMILY_THRESHOLDS` | The OKLCH bins. Order: chroma < 0.03 → black (L < 0.30) / white (L ≥ 0.92) / grey; very dark (L < 0.20, C < 0.06) → black; pale tints (L ≥ 0.96, C < 0.06) → white; warm hue 20–100 with L ≥ 0.70 and C ≤ 0.10 → nude; warm hue 30–100 below L 0.70 with C ≤ 0.13 (or very dark from hue 36) → brown; then hue bands: pink 340–20 (dark → red, or purple for 340–350), 20–45 coral when L ≥ 0.68 else red/orange (split at 36), orange 45–80, yellow 80–115 (dark → brown/olive green), green 115–170, teal 170–205, blue 205–290, purple 290–320, 320–340 pink when light and saturated else purple. Changing a value needs a migration that redefines `shade_color_family_from_hex()`; `packages/functions/tests/color-family.unit.test.cjs` checks the SQL constants match |
| `DUPE_LIMITS` | `{ defaultLimit: 5, maxLimit: 20, batchMaxShadeIds: 100 }` for the dupe endpoints (`color/dupes.ts`) |
| `DUPE_FINISH_FAMILIES`, `finishFamily(finish, families?)` | Built-in finish families for dupe compatibility (the fallback when no catalog is passed; seeded into `finish_type.family`): solid (creme/crelly/jelly/sheer), shimmer (shimmer/metallic/magnetic/duochrome/multichrome), holo, glitter (glitter/flake/topper), matte, thermal, glow; `other` has no family |
| `FinishFamilyMap`, `FinishFamilySource`, `buildFinishFamilyMap(finishTypes)` | Catalog-driven families (#320): finish name → `FinishFamily \| null` from `finish_type.family` rows layered over `DUPE_FINISH_FAMILIES` (a row with a `family` key wins, `null` = no family; rows without the key and names the catalog omits keep the built-in family; no catalog → the built-in map) |
| `finishCompatibility(targetFinishes, candidateFinishes, families?)` | `same` (same primary), `compatible` (same family or any shared finish), `different` (known, different families), `unknown` (missing/`other`/no family — never penalized); `families` defaults to `DUPE_FINISH_FAMILIES` |
| `PaletteColorKind`, `PALETTE_COLOR_KINDS`, `PALETTE_QUALITY_THRESHOLDS`, `classifyPaletteColor(hex)`, `isBackgroundPaletteKind(kind)`, `paletteVibrancyWeight(hex)` | Photo-palette quality (#105, `color/palette-quality.ts`): `light` (L ≥ 0.97, or L ≥ 0.90 with C < 0.05), `dark` (L < 0.22, C < 0.06), `skin` (hue 20–80, C 0.025–0.14, L 0.35–0.92) or `color`. Coarse on purpose (nudes read as skin), so the web hides these only by default and the API drops them only on request. `paletteVibrancyWeight` = 1 + min(C / 0.2, 1) for `preferVibrant` |
| `gradeDupe(distance, compatibility, sameEffects?)` | `{ colorGrade, grade }`: `dupeColorGrade`, dropped one step for `different` finishes; never `high` with other effects; `grade` null when LOW |
| `HARMONY_TYPES`, `getHarmonyTypeOptions(harmonyTypes?)`, `generateHarmonyPalette(sourceHex, harmony)`, `generateHarmonyColors(sourceHex, harmony)`, `suggestPaletteCompletion(anchorHexes)` | Color harmony rules (#384, `color/harmonies.ts`, moved from the web): hue rotations in OKLCH (gamut-mapped by reducing chroma, so lightness is kept; grays never rotate). Palette index 0 is the source (monochromatic: five steps dark → light). Used by the web search page / Pick for me and mobile By color / Goes with; `apps/web/src/lib/color-harmonies.ts` is a re-export shim |
| `analyzeCollectionGaps(hexes)`, `classifyHexToGapCell(hex)`, `gapCellToSeedHex(hue, lightness)`, `recommendFillableGapCells(analysis, supply, limit = 6)`, `gapCellKey`, `parseGapCellKey`, `sortGapCellsByGridOrder`, `HUE_FAMILY_ORDER`, `LIGHTNESS_BAND_ORDER`, `GAP_HUE_META`, `GAP_LIGHTNESS_META`, `GAP_LIGHTNESS_LIMITS`, `GAP_NEUTRAL_MAX_CHROMA` | Collection gap heatmap rules (#109, `color/gaps.ts`, moved from the web's `color-utils.ts`): 8 hue families × 5 OKLCH lightness bands, missing cells (0) and thin cells (`count <= max(1, floor(avg × 0.5))`), the "What to add next" order (`recommendFillableGapCells`, web and mobile: only cells with catalog supply, by shortfall against the catalog's share) and a representative in-gamut seed hex per cell (chroma clamped with `clampOklchToSrgb`, so every seed classifies back into its own cell). `apps/web/src/lib/color-utils.ts` re-exports the analysis functions; mobile `/gaps` and Pick for me use them directly |
| `suggestPairings(pick, polishes, max = MAX_PAIRINGS)`, `PairSuggestion`, `PairHarmony`, `PairablePolish`, `pairableDisplayHex(polish)`, `PAIR_MAX_DISTANCE` (0.12), `PAIR_NEUTRAL_MAX_CHROMA` (0.04), `TOPPER_FINISHES`, `MAX_PAIRINGS` (2) | "Pair it" rule (#272/#384, `color/pair-it.ts`): up to two owned companions for a pick, the complementary / analogous owned color polish nearest each harmony target within `PAIR_MAX_DISTANCE` (and closer to the target than to the pick; skipped for near-neutral picks) plus a topper / flake / glitter accent; `role` `accent` or `topper` for the mani log. Web `pick-for-me.ts` re-exports it; mobile Home uses it directly |
| `prepareDupeShade(shade)`, `prepareDupeCandidates(shades)`, `findDupes(target, candidates, { finishFamilies? })`, `summarizeDupes(id, dupes)`, `compareDupes` | Pure dupe finder: resolve each display hex (`resolveDisplayHexDetailed`) and OKLAB once, then O(N) per target; excludes the target's own id and candidates of another product category (color ↔ color, topper ↔ topper only, #349; `productCategory` on `DupeShade`/`PreparedDupeShade`, missing = color; the finish `topper` makes a color shade a topper); ordered by grade, finish compatibility, distance, brand/name |

### Rules both apps share (#1088)

Pure rules that the web and the Expo app import, with their tests beside them. A rule both apps need is written here from the start, never copied. Storage, alerts, the locale (left out: the device's own) and "is this still the same person" are parameters. The drift that was settled when they moved: `docs/agents/completed/1088-shared-rules.md`.

| File | Exports | What they decide |
|---|---|---|
| `inventory/status.ts` | `POLISH_STATUS_LABELS`, `isOwnedPolish`, `holdsBottles`, `heldBottles`, `bottleCount`, `statusChangePatch`, `startsWithOneBottle`, `shelfQuantity` | Who holds bottles, and what a status change or a tap in Rapid Add sends |
| `inventory/polish-write.ts` | `createTurns`, `writeFromWhatIsThere(now, { decide, send, failed, keepsChanging })`, `MAX_WRITE_TRIES`, `outcomeUnknown`, `conflictBody`, `changedPolish`, `hasLanded`, `isPolishUnchanged`, `COUNT_CHANGED_MESSAGE` | Changing a polish from a screen that may be out of date: made from what is there, with that as the condition, again after 409 `polish_changed`, and what a lost answer means (`hasLanded` is false for a patch with a field it does not compare). Under `changeFreshPolish` (web) and `changePolish` (app) |
| `inventory/limits.ts` | `POLISH_NAME_MAX_LENGTH`, `POLISH_NOTES_MAX_LENGTH`, `POLISH_MAX_TAGS`, `POLISH_TAG_MAX_LENGTH`, `POLISH_MAX_QUANTITY` | What the API takes for a polish; `lib/polish-request.ts` checks with the same constants |
| `inventory/off-wishlist.ts` | `backWhereItWas`, `removalText` | Where a polish went when its ♡ went off, and what a removal takes |
| `inventory/status-undo.ts` | `statusChangeText`, `undoOfStatusChange`, `statusUndoneText`, `statusNotUndoneText` | What a change of status says, and what puts the status, the bottles and the place back (#1133). Send the Undo only while the polish is as the change left it (`isPolishUnchanged`). Both apps use it (#1142) |
| `color/dupe-words.ts` | `similarText`, `dupeCalloutText`, `splitDupes`, `ADD_GUARD_TIMEOUT_MS` | What is said about dupes, and which may stop an add |
| `color/new-shade-dupes.ts` | `dupesForNewShade`, `heldPolishQuery`, `typedName` | The dupe check of a polish that does not exist yet; whether the add would take a polish the user has is asked of the API (`GET /api/polishes-held`) and passed in as `held` |
| `manual-add/` | `scanPrefillParams` / `parseScanPrefill`, `buildFinishOptions`, `finishLabel`, `savedOf`, `savedCase` | What a scan hands to the add form, its finishes, and which case a save came to |
| `money/typed-price.ts`, `money/price-text.ts`, `money/wishlist-value.ts` | `parsePriceInput`, `currencyOfSign`, `currencyForPrice`, `currencyNote`, `PRICE_FORMAT_ERROR`, `MAX_PURCHASE_PRICE`, `formatPrice`, `wishlistValueView`, `wishlistValueViewFromTotals` | A price as typed ("12,50", "1,234.56"; "1,500" is 1500 and "12.345" is refused) with the currency typed beside it ("€9", "9 CAD"; "$" is not guessed), read the same way by the forms and the import, except that a form takes only a known code (`money/currency-codes.ts`, `isCurrencyCode`); what a form's currency field takes from it and says (#1132); a price as shown, and what a wishlist adds up to |
| `looks/saved-look.ts` | `toSavedLook`, `addSavedLook`, `openSavedLook`, `unknownShadeIds`, `templateNameOf`, `savedLookFacts`, `savedLookOrder`, `namesToSend`, `failedRename`, `parseSkinTone` | A saved look in the list and opened again; a name waiting on the device |
| `looks/pile.ts` | `PILE_MIN` (2), `PILE_MAX` (12), `pileIds`, `pileParam`, `pileProblem`, `pileOf`, `pileDroppedText`, `PILE_DESTASH_NOTE`, `bestContrastPair`, `needsPair`, `noPairText`, `pileLeftOver` | "The pile" (#1130): its address (order kept, repeats and bad ids dropped), which of it the user owns and what was left out (marked Destash said apart from not owned, #1152), the two polishes that contrast best when no look puts two together, and what is said about a bottle in no look |
| `looks/swaps.ts`, `looks/included-polish.ts` | `withChosenSwaps`, `includedPolish`, `unansweredPolish`, `includedPolishId` | Swaps put on again when catalog rows arrive; "Looks with this polish" |
| `manis/days.ts` | `localIsoDate`, `addDays`, `isPastDay`, `dayText`, `formatWornOn` | Calendar days (`YYYY-MM-DD`) and how they are written |
| `manis/entries.ts` | `ManiEntry`, `MANICURE_ROLE_LABELS`, `defaultRoleFor`, `entryFromPolish`, `entryFromManicurePolish`, `oncePerRole`, `maniFormProblem`, `buildManicureRequest`, `isManiFormChanged`, `quickLogRequest` | The polishes of a mani as picked, checked and sent |
| `manis/mani.ts` | `isSameMani`, `maniMatchesRequest`, `restoreRequest`, `findNotLoggable`, `whatIsLostForGood`, `withWearStat` | Whether a mani is still what was shown, and what a delete loses for good |
| `manis/quick-log.ts` | `createQuickLogAttempts({ newId, storage? })`, `quickLog`, `isStillQuickLog`, `isBareQuickLog` | One mani per intention for every one-tap button |
| `color/photo-palette.ts`, `color/color-name.ts` | `togglePaletteColor`, `activePaletteColors`, `activeColorGroups`, `matchPercent`, `formatFraction`, `MATCH_SCOPE_OPTIONS`, …; `colorInWords`, `colorTitle` | Which photo colors take part in Photo Match; a color in plain words, coral included |
| `color/gap-map.ts` | `placePolishes`, `squareStates`, `squaresToFill`, `squareName`, `squarePlace`, `readableTextOn`, `contrastRatio` | The Gap Map's squares |
| `pick/pick-for-me.ts` | `pickForMe` (`among`: only from these; `amongIs`: a pile or a list), `pickFromText(scope)` ("From Bin 1", "From your search", "From your whole collection", #1134), `canBePicked`, `scorePickCandidates`, `PICK_WEIGHTS`, `visiblePickReasons`, `pushPickHistory`, … | "Pick for me": weights (documented in the file), the draw, the reasons |
| `stats/collection-panels.ts` | `statsCurrencies`, `findSpend`, `findCostPerWear`, `formatMoney`, `barPercent`, `sharePercent`, `formatMonthOf`, `formatWornDate`, `polishCount`, `statsDisplayHex` | The stats panels |
| `import/import-review.ts` | `checkImportFile`, `buildImportPreview`, `setRowDecision`, `changedDecisions`, `importRowPlans`, `loweredCounts`, `polishesToImport`, … | The CSV import wizard's review, also what it says about a count it replaces |
| `capture/frame-queue.ts` | `framesReducer`, `summarizeFrames`, `MAX_CAPTURE_FRAMES`, `frameQuality`, `captureStartMetadata`, `hasScanEvidence`, `isFrameCapError`, `scanIsFull` | The photos of a scan on their way, what is sent, and what a refusal means |
| `capture/bottle-answer.ts`, `capture/shelf.ts` | `bottleAnswer`, `pickable`, `candidateBrand`; `shelfEntryKey`, `shelfStatus`, `withShelfEntry`, `formatShelfAge`, `SHELF_MAX_ENTRIES` | What a bottle check comes to; what both Rapid Add shelves have in common |
| `constants/filter-params.ts` | `parseColorFamilyParam`, `parseProductCategoryParam`, `toggleInOrder` | The filters of a link |
| `constants/shop-handles.ts` | `shownCollection`, `isShopList` | Whether a collection is shown, or is a shop's list ("all-products") or a finish ("chrome") stored as one (#1132) |
| `account-menu.ts`, `private-image.ts` | `ACCOUNT_MENU_ENTRIES`; `PRIVATE_IMAGE_PATH_PREFIX`, `privateImageOutcome` | The account menu's entries; how loading a private image can end |

### `types/user.ts`

| Type | Description |
|------|-------------|
| `User` | User entity (id, email, displayName, avatarUrl, authProvider, timestamps) |
| `AuthProvider` | `"apple" \| "facebook" \| "google" \| "email"` |
| `AuthConfig` | B2C configuration (authority, clientId, knownAuthorities, redirectUri, scopes) |
| `AdminUserListItem` | Admin user-management table row (`userId`, `displayName`, role, `state`, `suspendedAt`, `lastSeenAt`, linked identities, and activity counts) |
| `AdminUserListResponse` | Admin user list payload wrapper (`users`, `total` matching the filters, `limit`, `offset`) |
| `AdminUserListQuery` | `GET /api/users-admin` query: `q`, `role`, `state`, `sort`, `dir`, `limit`, `offset` (#45) |
| `AdminUserState` / `ADMIN_USER_STATES` | `"active" \| "suspended"` (#45) |
| `AdminUserSort` / `ADMIN_USER_SORTS` | `"created" \| "lastSeen" \| "email" \| "inventory"` (#45) |
| `AdminUserIdentity` | Linked external identity (`externalId`, `email`, `createdAt`, `lastSeenAt`) |
| `AdminUserDetailResponse` | `GET`/`PATCH /api/users-admin/{id}`: `user`, `identities`, `suspendedReason`, `suspendedByUserId`, newest 20 `auditEvents` |
| `AdminUserUpdateRequest` | `PATCH /api/users-admin/{id}` body: `handle`, `suspended`, `suspendedReason`, `note` (role is not editable: assigned in Entra) |
| `AdminUserDeleteRequest` | `DELETE /api/users-admin/{id}` body (#1214): `confirm: "DELETE"`, optional `staleAdminRole` (the admin's word that a suspended account's stored `admin` role is out of date) and `note` |
| `AdminUserDeleteResponse` | Its 200 body: `deleted: true`, `userId`, `mediaPending` (private photo blobs still in storage, left to the orphan-media sweep) |
| `AdminUserDeleteErrorCode` | `"confirmation_required"` (400) \| `"cannot_modify_self"` (409) \| `"admin_account"` (403) \| `"owns_admin_data"` (409) \| `"delete_failed"` (500: rolled back, nothing was deleted) |
| `AdminAuditEvent` / `AdminAuditAction` | `admin_audit_event` row: actor, target, `user.update \| user.suspend \| user.unsuspend \| user.merge \| user.delete \| shade.vendor_hex_promote \| shade.vendor_hex_demote \| shade.catalog_merge \| shade.catalog_delete \| data_source.permission \| data_source.enable \| data_source.disable \| data_source.images \| brand.create \| brand.profile_update \| feature_flag.update \| barcode.move \| barcode.retire \| barcode.promote \| barcode.dismiss` (the `shade.*`, `data_source.*`, `brand.*`, `feature_flag.*` and `barcode.*` actions have no target user; the shade, source or brand id, the feature's name, or the code and its polishes, is in `changes`), `changes`, `note`, `createdAt` |
| `AdminUserMergeRequest` | Admin payload for duplicate-account repair (`sourceUserId`, `targetUserId`) |
| `AdminUserMergeResponse` | Admin merge result summary (moved row counts incl. `mergedManicureRows` and `mergedLookRows` + merge status/message) |

### `types/invitations.ts` (the beta's invite list, #1177)

| Export | Description |
|---|---|
| `AdminInvitation`, `AdminInvitationListResponse` | `GET /api/invitations-admin`: address, when invited, joined, state of the latest invite email |
| `AdminInviteRequest`, `AdminInviteResponse` | `POST /api/invitations-admin` |
| `parseInviteList`, `normalizeInviteEmail` | Addresses in pasted text, and what is not one; the form an address is stored in |
| `NOT_INVITED_CODE`, `MAX_INVITES_PER_REQUEST` | `code` of the 403 for an address not on the list; 200 |

### `types/account.ts` (the caller's own account: profile #701, self-serve deletion #539)

| Type | Description |
|------|-------------|
| `ACCOUNT_DELETE_CONFIRMATION` | `"DELETE"`: the value the request body must carry and the web page asks the user to type |
| `AccountCreateRequest` | `POST /api/account` body: `displayName`, and optionally `emailPreferences` with `emailWordingVersion` (#1081; the source is always `first_sign_in`) |
| `AccountProfile` | `GET` / `POST` / `PATCH /api/account` body: `userId`, `email` (only a proven address, else null), `displayName` (null until stored), `emailPreferences` (null until a choice is made; left out while site email is off) |
| `AccountProfileUpdateRequest` | `PATCH /api/account` body: `displayName`, `emailPreferences` (with `emailChoiceSource`, and optionally `emailWordingVersion`), or both. While site email is off only a no to a stored yes counts |
| `EmailPreferences`, `EmailChoiceSource` | The choices about optional email, `{ welcome, newsletter }` (#1081), and where one was made: `"first_sign_in"` \| `"account_page"` |
| `EMAIL_WORDING_VERSION` | Which text about email the screens show, stored with each choice. Change it when that text changes |
| `normalizeDisplayName`, `DISPLAY_NAME_MAX_LENGTH` | The tidied name, or null when it is not one (empty, over 60 characters, no letter or digit, control or direction-override characters, an email address, or "unknown"). The API and the web use the same rule |
| `ACCOUNT_DELETE_IDENTITY_NOTE` | What the API response and the UI show: "Your sign-in itself is not deleted. If you sign in again, you can start a new, empty account." |
| `NO_ACCOUNT_CODE`, `isNoAccountError(error)` | `"no_account"`: the 401 of a good sign-in without an account (never started, or deleted), and the check for it on an API error |
| `NoAccountErrorBody` | Body of that 401: `error`, `code`, and `emailChoiceFor`, the address the caller's own sign-in proves (left out while site email is off, when none is proven, and by `/api/auth/validate`) |
| `DeleteAccountRequest` | `DELETE /api/account` body: `{ confirm: "DELETE" }` |
| `DeleteAccountResponse` | 200 body: `deleted: true`, `message` (the identity note), `mediaPending` (private photo blobs known to be still in storage, each counted once, left to the orphan-media sweep; normally 0) |
| `DeleteAccountErrorCode` | `"confirmation_required"` (400) \| `"admin_account"` (403) \| `"owns_admin_data"` (409) \| `"delete_failed"` (500: the transaction rolled back, nothing was deleted) |

### `account-deletion.ts` and `contact-email.ts` (shared by the web and mobile account screens)

| Export | Description |
|------|-------------|
| `deletedWithAccount({ storagePlaces })`, `accountDeletionText({ storagePlaces })` | What goes with the account, as a list and in one sentence; the places only while that feature is on (#1152) |
| `isDeleteConfirmationTyped(input)` | The typed confirmation, any case, outer spaces ignored |
| `accountDeleteErrorMessage(error)` | What to show when `DELETE /api/account` fails: the API's message for a 4xx, `ACCOUNT_NOT_DELETED_MESSAGE` only for its own `delete_failed`, else `ACCOUNT_DELETE_UNCONFIRMED_MESSAGE` |
| `parseContactEmail(raw)` | One plain email address or null, for the build-time contact address (`NEXT_PUBLIC_CONTACT_EMAIL`, `EXPO_PUBLIC_CONTACT_EMAIL`) |
| `FEEDBACK_SUBJECT` | Subject of the "Send feedback" email |

### `types/barcodes-admin.ts` (admin Barcodes tab, #1023)

| Type | Description |
|------|-------------|
| `BarcodeCoverageResponse` / `BarcodeCoverageBrand` | `GET /api/barcodes-admin/coverage`: polishes with and without a shared code, shared and learned codes per brand, totals |
| `BarcodeLookupResponse` / `BarcodeLookupItem` | One code: `shared` (`SharedBarcode`: polish, source, last admin decision, `retired`) and `learned` (`LearnedBarcodeCount`: how many users per polish; `shade: null` = private polishes) |
| `BarcodeMoveRequest` / `BarcodeRetireRequest` | A correction with what the admin saw (`BarcodeExpectation`: `expectedShadeId`, `expectedRetired`) |
| `BarcodeCandidatesResponse` / `BarcodeConflictsResponse` | Learned codes that agree, and codes that stand for two polishes; `minUsers: null` = switched off |
| `BarcodeCandidateRequest` | Promote or dismiss, with the polish and the count the admin saw |
| `BarcodeAdminErrorCode` | `barcode_not_shared`, `barcode_changed`, `shade_not_active`, `promotion_off`, `candidate_changed` |
| `BARCODE_INPUT_MAX_LENGTH` | Longest code read (40) |

### `types/sources-admin.ts` (admin Sources tab)

| Type | Description |
|------|-------------|
| `SOURCE_PERMISSION_STATUSES` / `SourcePermissionStatus` | `not_needed \| not_asked \| asked \| granted \| declined` |
| `SOURCE_PERMISSION_CHANNELS` / `SourcePermissionChannel` | How the OK was given: `email \| dm \| form \| phone \| other` |
| `SourcePermission` | Stored `data_source.metadata.permission`: status, `askedAt`, `decidedAt`, `grantedBy`, `channel`, `summary`, `imagesGranted`, `recordedByUserId`, `recordedAt` |
| `AdminSourceKind` | `brand \| retailer \| feed` (`sourceKindFromMetadata`) |
| `AdminSourceLastJob` / `AdminSourceListItem` | One `data_source` row for `GET /api/sources-admin`: `brandName` (the brand whose own store it is, else null), kind, connector, `needsStoreOk` (false for open-data sources), on/off, permission, verification summary, last job (with its pipeline `stage`), listing and shade counts |
| `AdminSourceListResponse` / `AdminSourceDetailResponse` | List payload; one source with notes and its audit history (`GET /api/sources-admin/{id}`) |
| `AdminSourcePermissionRequest` | `PUT /api/sources-admin/{id}/permission` body, discriminated by `action`: `asked`, `granted`, `declined` or `images` (toggle `imagesGranted` on a grant) |
| `AdminSourceEnabledRequest` | `PUT /api/sources-admin/{id}/enabled` body: `enabled`, `override?` |
| `BRAND_PLATFORMS` / `BrandPlatform` | `shopify \| woocommerce \| bigcartel \| custom \| feed \| none \| unknown` |
| `BRAND_BLOCKER_PRESETS` | The three quick-pick blockers in the brand panel (custom site, Cloudflare, no official store) |
| `BrandIngestProfile` | `brand_ingest_profile` row as the API returns it: `websiteUrl`, `platform`, `blocker`, `notes`, `ownDataSourceId`, `updatedAt` |
| `AdminBrandSourceRef` | A store or retailer linked to a brand: `dataSourceId`, `displayName`, `connector`, `kind`, `enabled`, `permissionStatus`, and `link` (how it was matched: own stores `explicit` (profile link), `metadata` (`metadata.brand`) or `name` (display name equals the brand or an alias, letters and digits only); retailers `listings`) |
| `BrandSupply` | `own \| retailer \| both \| none` (the Supplied by filter) |
| `AdminBrandListItem` / `AdminBrandListResponse` | Brand row for `GET /api/brands-admin`: color and other shade counts, own store, retailers, profile, latest ingest |
| `AdminBrandProfileRequest` | `PUT /api/brands-admin/{id}/profile` body: `websiteUrl`, `platform`, `blocker`, `notes`, `ownDataSourceId`; a value sets it, `null` clears it, a missing key keeps it |
| `AdminBrandCreateRequest` / `AdminBrandCreateResponse` | `POST /api/brands-admin` body (`name`, optional `profile`) and result (`brand`; `brand_exists` is a 409 with the brand id) |

### `types/shade-review.ts`

Admin review queue for `user_submitted` shades (`/api/shades-admin/review*`).

| Type | Description |
|------|-------------|
| `ShadeReviewStatus` | Last admin decision on a shade: `"approved" \| "rejected" \| "merged"` (null = not reviewed) |
| `ShadeReviewQueueState` | Queue slice to list: `"pending" \| "rejected"` |
| `ShadeReviewHexes` | Vendor/detected/name hexes plus `displayHex`/`displaySource` |
| `ShadeReviewItem` | One submission: brand, name, finishes, hexes, `createdAt`, `createdByUserId`, `submitterCount`, last review decision, `exactMatch` and `candidates` |
| `ShadeReviewExactMatch` / `PrivateMatchDifference` | The one active catalog shade with a submission's brand and name (`shadeId`, `brand`, `name`), and what contradicts the pair: `"finish" \| "collection" \| "vendor_code" \| "color_differs" \| "holder_declined"` |
| `UNSEEN_DIFFERENCES_CODE` / `ShadeReviewUnseenDifferencesResponse` | The 409 of a queue merge that something speaks against which the request did not name (`differences`: all of it) |
| `CatalogMatchOffer` / `CatalogMatchResponse` | The catalog's polish offered for a private one (`GET /api/polishes/{id}/catalog-match`: `{ offer }`, null when there is nothing to ask) |
| `CatalogMatchAnswerRequest` / `CatalogMatchAnswerResponse` | `{ answer: "accept" \| "decline", catalogShadeId }` / the answer and the shade the user's polish is on now |
| `ShadeReviewMergeCandidate` | An active shade it could merge into: `similarity` (0.7 × name/alias + 0.3 × brand trigram), `nameSimilarity`, `sameBrand`, OKLAB `colorDistance`, `inventoryCount`, `swatchImageUrl` |
| `ShadeReviewListResponse` / `ShadeReviewCandidatesResponse` | Queue page (`items`, `total`, `page`, `pageSize`, `state`) / candidate search result (`shadeId`, `query`, `candidates`) |
| `ShadeReviewApproveRequest` | Optional approve edits (`brand`, `name`, `finishes`, `collection`, `colorName`, `vendorHex`, `nameHex`, `note`); a changed `vendorHex` counts as checked (#1158) |
| `ShadeReviewMergeRequest` / `ShadeReviewRejectRequest` | `{ targetShadeId, keepNameAsAlias?, acknowledgedDifferences?, note? }` / `{ note? }` |
| `ShadeReviewActionResponse` / `ShadeReviewMergeResponse` | Action result (`status`, `reviewStatus`, `reviewedAt`, `reviewedByUserId`, `message`); merge adds `targetShadeId` and moved/combined inventory, alias, SKU and swatch counts |

### `types/looks.ts`

Looks (`/polishes/looks`) vocabulary and saved looks (`GET/POST/PATCH/DELETE /api/looks`, table `user_look`). The recommender itself is in `looks/`.

| Type | Description |
|------|-------------|
| `LOOK_OCCASIONS` / `LookOccasion` | `work`, `date`, `party`, `everyday`, `formal` |
| `LOOK_MOODS` / `LookMood` | `soft`, `bold`, `edgy`, `playful` |
| `LOOK_FINISHES` / `LookFinish` | Finish preferences: `gloss`, `matte`, `chrome`, `holo`, `flake`, `sheer` |
| `LOOK_STEP_ROLES` / `LookStepRole` | `base`, `accent`, `topper` |
| `LOOK_STEP_SOURCES` / `LookStepSource` | `owned`, `catalog` (to buy), `template` (color only) |
| `LookVibe` | `{ occasion, mood, finish \| null, ownedOnly, skinTone?: SkinTone \| null }` |
| `SavedLookStep` | `{ role, label, hex, source, shadeId?, brand?, name? }` — display snapshot, never joined to shades server-side |
| `SavedLookInput` / `SavedLook` | `{ id (look key), templateId, name, vibe, steps }`; `SavedLook` adds `savedAt` and the optional `worn` (`LookWear { count, lastOn }`, manis logged from it; null for none) |
| `SavedLookRenameRequest`, `MAX_LOOK_NAME_LENGTH` (60), `normalizeLookName(raw)`, `isSavedLookKey(value)` | `PATCH /api/looks` `{ id, name }`; a name as one tidy line or null; whether a value can be a look key (#1015) |
| `SavedLookListResponse` | `GET /api/looks`: `{ looks }`, newest first |
| `SavedLooksFullResponse` / `SavedLookReplaceOption` | 409 of `POST /api/looks` at the limit: `{ error, code, looks: { id, name, savedAt, shared }[] }`, oldest first. `code` is `SAVED_LOOKS_FULL_CODE` (`saved_looks_full`) or `SAVED_LOOK_SHARED_CODE` (`saved_look_shared`: the look to replace has a live share link) |
| `savedLookKey(templateId, steps)` | `<templateId>:<shadeId or "-" per step>` — saving the same combo twice is one look |
| `validateSavedLookInput(input)` | Returns a `SavedLookValidation`. The one validation rule (API body and web localStorage): enums, `#RRGGBB` hexes, trimmed/capped text, 1–4 steps, ≤ `MAX_LOOK_STEPS_BYTES` of JSON, `id` = look key; drops unknown fields |
| `MAX_SAVED_LOOKS` / `MAX_LOOK_STEPS` / `MAX_LOOK_STEPS_BYTES` | `30` / `4` / `3500` |

### `types/runtime-settings.ts` (admin Settings tab)

| Type | Description |
|---|---|
| `RuntimeSetting` | One app setting an admin can override: `key` (the environment variable), `label`, `description`, `group`, `type` (`flag` \| `integer`), `min` / `max`, `minWhenOn` (a number whose 0 means off: the smallest value that switches it on), `defaultValue`, `deployedValue`, `overrideValue`, `effectiveValue`, `quotedByPrivacyPolicy`, `updatedAt`, `updatedBy` |
| `RuntimeSettingType`, `RuntimeSettingGroup`, `RUNTIME_SETTING_GROUPS` | `flag` or `integer`; the groups the tab shows (`features`, `capture`, `hex-detection`, `ingestion`) |
| `RuntimeSettingsResponse` | `{ settings: RuntimeSetting[]; refreshSeconds: number }` — `GET /api/settings-admin` and the answer of both writes |
| `RuntimeSettingUpdateRequest` | `{ value: string }` — body of `PUT /api/settings-admin/{key}` |

### `types/feature-flags.ts`

| Type | Description |
|---|---|
| `FEATURE_FLAG_NAMES` | `["shareableWishlist", "shareableLooks", "bottleCapture"]` — the flags `GET /api/config/flags` reports (internal flags never appear) |
| `PublicFeatureFlagName` | Union of `FEATURE_FLAG_NAMES` |
| `USER_FEATURE_NAMES` / `UserFeatureName` / `USER_FEATURES` | The user-facing features switched in the admin page (#969): `looks`, `trendingLooks`, `photoMatch`, `gapMap`, `maniLog`, `stats`, `manualAdd`, `inventoryMode`, `multiColor` and `storagePlaces` (these three start off), with the label and description the admin reads |
| `FEATURE_AUDIENCES` / `FeatureAudience` / `FEATURE_MAX_USERS` | Who sees a feature that is on: `everyone`, `admins` or `users` (at most 200 listed people) |
| `UserFeatures` | `Record<UserFeatureName, boolean>`; `allUserFeatures(on)`, `parseUserFeatures(raw)` (known names, on only for `true`) and `isUserFeatureName(value)` go with it |
| `AdminFeatureFlag` / `AdminFeatureFlagListResponse` / `AdminFeatureFlagUpdateRequest` | `/api/feature-flags-admin` payloads |
| `FeatureFlagsResponse` | `{ flags: Record<PublicFeatureFlagName, boolean>; features: UserFeatures; featuresUnavailable?: true; aiReplayMode?: "record" \| "replay" }` (`featuresUnavailable`: the features could not be read, keep the last answer; `aiReplayMode` only from a local host running the AI record/replay harness) |

### `types/wishlist-share.ts`

Shareable wishlist (#268), behind the server flag `SHAREABLE_WISHLIST_ENABLED` (off by default).

| Type | Description |
|------|-------------|
| `WishlistShareStatus` | Owner view of their link (`GET/POST/PATCH/DELETE /api/wishlist-share`, `POST /api/wishlist-share/rotate`): `enabled`, `token` (re-derived; null when none or no longer derivable), `path` (`/w/?token=…`), `displayName`, `wishlistCount` (polishes the link shares), `hiddenCount` (own `user_submitted` shades kept private), `createdAt`, `rotatedAt` |
| `WishlistShareEnableRequest` | `{ displayName?: string \| null }` — optional public name (≤ 60 chars, no email addresses) |
| `PublicWishlistItem` | Public allowlist entry: `brand`, `name`, `finishes`, `hex` (display hex), `estimated` (only guessed from the name), `topper`, `imageUrl` (public catalog image or null) |
| `PublicShareRequest` | `{ token }`: body of `POST /api/shared-wishlist` and `POST /api/shared-look` |
| `PublicWishlistResponse` | `POST /api/shared-wishlist`: `{ displayName, items, totalCount }` (`items` is cut at 500, `totalCount` is not) — no ids, email, notes, prices or quantities |
| `wishlistSharePath(token)` | Web path of the public page, `/w/?token=<token>` (static export → query param) |
| `WISHLIST_SHARE_FEATURE_DISABLED_CODE` | `"feature_disabled"` — `code` of the 404 every wishlist-share route returns while the flag is off |
| `SHARE_OFF_CODE` | `"share_off"`: `code` of the 404 for renaming or replacing a link that is off (wishlist and look) |
| `WISHLIST_SHARE_DISPLAY_NAME_MAX_LENGTH` | `60` |

### `types/look-share.ts`

Shareable looks: a public, read-only link for one saved look, behind the server flag `SHAREABLE_LOOKS_ENABLED` (off by default).

| Type | Description |
|------|-------------|
| `LookShareStatus` | Owner view of one look's link (`GET/POST/PATCH/DELETE /api/look-share`): `lookKey`, `enabled`, `token` (re-derived; null when off or no longer derivable), `path` (`/l/?token=…`), `displayName`, `createdAt`, `revokedAt` |
| `LookShareListResponse` | `GET /api/look-share`: `{ shares }`, the caller's live links |
| `LookShareCreateRequest` | `{ lookKey, displayName? }`: share a saved look and/or set its public name (≤ 60 chars, no email addresses; omit to keep); also the body of `PATCH`, which only renames a live link |
| `PublicLookStep` | Public allowlist step: `role`, `brand`/`name` (null for a color chip), `finishes`, `hex`, `estimated`, `topper`, `imageUrl` (public catalog image or null) |
| `PublicLookVibe` | `{ occasion, mood, finish }` (no "owned only") |
| `PublicLookResponse` | `POST /api/shared-look`: `{ displayName, templateId, vibe, steps }`. No ids, email, ownership, notes, prices or saved free text |
| `lookSharePath(token)` | Web path of the public page, `/l/?token=<token>` (static export → query param) |
| `LOOK_SHARE_FEATURE_DISABLED_CODE` | `"feature_disabled"`: `code` of the 404 every look-share route returns while the flag is off |
| `LOOK_SHARE_REVOKED_CODE` | `"share_revoked"`: `code` of the public 410 for a link its owner turned off |

### `types/voice.ts`

Nothing uses these yet: voice is not built (`docs/voice-rapid-add-design.md`).

| Type | Description |
|------|-------------|
| `VoiceProcessRequest` | Audio format declaration (`wav \| webm \| ogg \| mp3`) |
| `ParsedPolishDetails` | AI-extracted fields from voice transcription + confidence score |
| `VoiceProcessResponse` | Parsed result + optional alternative suggestions |
| `VoiceCommand` | Discriminated union: `add \| update \| delete \| search` actions |

### `capture/frame-quality.ts`

Frame exposure/focus thresholds, moved from the web's `lib/camera.ts` (which re-exports them) so the capture API can judge stored frames too. Pure.

| Export | Description |
|--------|-------------|
| `FRAME_QUALITY_THRESHOLDS` | `{ minBrightness: 0.15, maxBrightness: 0.92, minSharpness: 0.012 }` |
| `FrameQualityMetrics` / `FrameQualityWarning` | `{ brightness, contrast, sharpness }` and `"too-dark" \| "too-bright" \| "blurry"` |
| `assessFrameQuality(metrics)` | The warnings for measured metrics |
| `frameQualityWarningsFromQuality(quality)` | The same from a frame's `quality` object (numeric `brightness` and `sharpness`); `[]` when either is missing, e.g. mobile frames |

### `capture/bottle-flow.ts`

Client-side state for the bottle photo flow (front, bottom, glass, optional box), shared by the web and mobile camera screens. Pure: the apps wrap it in their own reducer hook.

| Export | Description |
|--------|-------------|
| `BOTTLE_DEFAULT_SURFACE_ORDER` / `DEFAULT_SURFACE_PROMPTS` | Local surface order (`front, bottom, glass`) and the prompt copy used before the server has spoken (the server's copy is canonical and a test keeps them equal) |
| `surfaceFromQuality(quality)` | The `BottleSurface` named by a frame's `quality.surface`, or `null` |
| `BottleFlowClientState` / `INITIAL_BOTTLE_FLOW_STATE` | Session started, the server's `nextFrame`, captured and skipped surfaces, brand echo and brand conflict |
| `bottleFlowReducer(state, action)` | Handles `session_started`, `frame_uploaded`, `surface_skipped`, `check_received` and `reset`; an absent `nextFrame` means the server asked for nothing more |
| `deriveBottleCameraView(state, { brandKnown })` | What the camera shows (`BottleCameraView`: surface, prompt, hint, reason, optional, step of total); `null` = nothing left to ask, call check |
| `shouldAutoCheck(state, uploadedFrames)` | True right after an upload when the server asked for nothing more and at least one frame is uploaded |
| `shouldCheckBarcodeFrame(session, barcode, { bottleSequence })` | Whether a freshly decoded barcode is checked at once: never in the bottle sequence (the frame's `nextFrame` decides), nor while photographing the label or once a verdict shows (#553) |
| `stillFrameTarget(event, view)` / `StillFrameTrigger` | The frame type and surface a photo is sent as: a shutter, auto-shutter or file photo is the prompted surface's frame even with a barcode in view; a live barcode read stays a barcode frame |
| `deriveBottleCaptureView(state, { brandKnown, pending })` | `{ view, reading }`: what the camera shows while photos are still being read (`pending` = surfaces taken but not yet answered). Asks for the next surface of the local order that is not captured, skipped or pending; `view: null` with `reading: true` = wait for the server. With nothing pending it is `deriveBottleCameraView`, except that a server ask for a surface already photographed or an optional one waits until the local order is done |
| `serverWantsNoMoreFrames(state)` | True when a started session's latest answer asked for nothing more: a photo taken ahead and not yet sent is dropped |
| `onlyOptionalBoxLeft(state, { brandKnown })` | True when the only thing left to photograph is the optional box: the client checks now instead of waiting for a photo or a skip |

### `capture/guide-region.ts`

The bottle-flow outline and `quality.guideRegion`, shared by the web, the Expo app and the server's default region. Pure.

| Export | Description |
|--------|-------------|
| `DEFAULT_GUIDE_REGIONS` | The default region per bottle surface as 0–1 fractions: the outline the Expo app draws, the web's fallback when its (smaller) drawn outline cannot be measured (`AUTO_SHUTTER_REGIONS`), and the region the capture API measures when a frame has no `guideRegion` |
| `GUIDE_REGION_MIN_SIDE` | 0.05: the server ignores a region with a smaller side |
| `guideRegionInFrame({ guide, element, frame, mirrored? })` / `Size` / `ElementRect` | Where an outline drawn over a centred cover-crop preview lies in the camera frame, as fractions; `null` for anything it cannot map exactly |
| `guideRegionForFrame({ bottleCapture, surface, trigger, shown })` / `ShownGuide` | The region to send: only a bottle-flow shutter or auto-shutter photo of the surface whose outline was drawn |

### `capture/read-panel.ts`

| Export | Description |
|--------|-------------|
| `readPanelRows(summary, liveBarcode)` / `ReadPanelRow` | "What we've read" rows (barcode, brand, shade name, color, finish) from a `CaptureReadSummary`, with what the latest photo added marked `isNew`; a barcode read on the device shows before the server answers |

### `capture/sticky-hints.ts`

Rapid Add's remembered brand/finish/collection hints ("Going through: Loud Lacquer"). Pure: the apps own the storage (`stickyHintsStorageKey` is the per-user key).

| Export | Description |
|--------|-------------|
| `StickyHints` / `EMPTY_STICKY_HINTS` | `brand`, `brandCanonical`, `brandId`, `finish`, `collection` (all nullable) |
| `STICKY_HINTS_STORAGE_PREFIX` / `STICKY_HINT_MAX_LENGTH` / `stickyHintsStorageKey(userId)` | Storage key prefix, the 200-character cap per field and the per-user key (`anon` when signed out) |
| `parseStickyHints(raw)` / `serializeStickyHints(hints)` | Tolerant parse of stored JSON (trims, drops blanks and over-long values, anything else gives the empty hints) and the matching serializer |
| `isBatchMode(hints)` / `batchHeaderLabel(hints)` | Batch mode is on while a brand is set; the header label, `null` when off |
| `hintsToStartMetadata(hints)` | `metadata` for `POST /api/capture/start` (canonical brand preferred, no undefined keys) |
| `withBrandEcho(hints, echo)` / `switchBrand(hints, read)` | Remember the catalog brand the server matched; switch the batch to the brand read from a bottle |

### `capture/create-card.ts`

The "add it as new" card for a bottle the catalog could not match. Pure.

| Export | Description |
|--------|-------------|
| `CreateCardModel` / `deriveCreateCard(check, { afterNoneOfThese })` | The prefilled card from a check's `suggestedShade`; `null` when matched, while candidates are on screen (a `needs_question` check with candidates, until "None of these"), or without a suggestion; an `unmatched` check with a suggestion is always a card. `brandNeedsConfirm` is true when the brand was only read from the bottle |
| `CreateCardEdits` / `canSubmitCreateCard(card, edits)` | The user's edits; submit needs a brand and shade name, and a read brand confirmed or edited |
| `createPolishRequestFromCard(card, edits, status)` | The `PolishCreateRequest` (color family from the hex, `detectedHex`, `finishes`, `barcode`, `captureId`; quantity 1 owned, 0 wishlist) |

### `types/capture.ts`

| Type | Description |
|------|-------------|
| `CaptureStatus` | Capture lifecycle status: `processing \| matched \| needs_question \| unmatched \| cancelled` |
| `CaptureFrameType` | Frame classification: `barcode \| label \| color \| other` |
| `CaptureQuestionType` | Clarifying question type for adaptive flow |
| `CaptureQuestionStatus` | Question status: `open \| answered \| skipped \| expired` |
| `CaptureGuidanceConfig` | Capture guidance contract returned by `/api/capture/start` |
| `CaptureQuestion` | Open question payload used by status/finalize/answer responses |
| `CaptureStartRequest` / `CaptureStartResponse` | Start capture session payloads; the response's optional `brandHint?` (`CaptureBrandHintEcho`) and `nextFrame?` exist only while `BOTTLE_CAPTURE_ENABLED` is on; the admin-only `labelDeployment?` names the deployment that reads the session's labels (evaluations, #625) and is echoed when accepted |
| `CaptureFrameRequest` / `CaptureFrameResponse` | Add frame payloads (`imageId` or `imageBlobUrl`); the response's optional `check` is the read-only verdict for a `barcode` frame with a valid on-device decoded `quality.gtin` (#21), and `nextFrame?` the next photo ask (bottle flow) |
| `CaptureGuideRegion` | `quality.guideRegion` on a bottle-flow surface frame: the preview outline the client drew as `{ x, y, w, h }` 0–1 fractions of the frame image as sent (not of the cropped preview); the server measures the glass color inside it and drops a printed name read far outside it. Web sends it for shutter/auto-shutter surface photos and the Expo app for shutter surface photos (`capture/guide-region.ts`); uploads send none |
| `CaptureFinalizeRequest` / `CaptureFinalizeResponse` | Optional `storagePlaceId`, where a new bottle goes (#1117; also on `CaptureAutoAddRequest` and `CaptureAnswerRequest`); finalize response with session status and optional question |
| `CaptureStatusResponse` | Session status payload with confidence/accepted entity/question, and `nextFrame?` (bottle flow; `null` on a terminal session) |
| `CaptureSessionOutcome` / `CAPTURE_SESSION_OUTCOMES` | How a session ended, weakest first: `abandoned`, `dismissed`, `wishlisted`, `added` (a stronger one replaces a weaker one) |
| `CaptureAutoAddRequest` / `CaptureAutoAddResponse` / `CaptureAutoAddUndoResponse` | Inventory mode's add without a tap (`added` / `exists` / `undone`) and taking it back (`removed` / `one_less` / `kept` / `nothing`), #533 |
| `CAPTURE_AUTO_ADD_REFUSED_CODES` / `CaptureAutoAddRefusedCode` | `code` of the 409 that refuses an automatic add: `no_confident_match`, `shade_not_addable` |
| `CaptureTakeBackResponse` | Taking back one save of the inventory review: `restored` / `kept` / `nothing` |
| `CaptureUndoResponse` | `POST /api/capture/{captureId}/undo`: `shadeId`, `restored` (status and quantity before the save, or null) and `shadeDeleted` |
| `CaptureDismissResponse` | `POST /api/capture/{captureId}/dismiss`: `captureId` and the stored `outcome` |
| `CaptureAnswerRequest` / `CaptureAnswerResponse` | Answer question payloads for adaptive loop: `answer` is optional (required unless `skipSurface?` is sent; `skipSurface` skips a bottle photo of that surface); the response's `nextFrame?` is returned for a `skipSurface` answer |
| `CaptureOwnershipRelationship` | Caller's relationship to a matched shade: `owned \| wishlisted \| notOwned` |
| `CaptureOwnership` | `{ relationship, quantity? }` (`quantity` = total owned, only when `owned`) |
| `CaptureCheckOutcome` | Resolver outcome reported by check: `matched \| needs_question \| unmatched` |
| `CaptureCheckCandidate` | Match/candidate with `entityType`, `entityId`, `shadeId`, `display`, `confidence`, `ownership`, optional display `hex` and `finishes` (swatch) |
| `CaptureCheckResponse` | `POST /api/capture/{captureId}/check` payload: outcome, confidence, `match?`, `candidates`, `questionKey?`, unchanged session `status` (read-only, never touches inventory); bottle flow adds `nextFrame?`, `suggestedShade?` (the create card's prefill) and `brandConflict?` |
| `BOTTLE_SURFACES` / `BottleSurface` | Photographed surfaces: `front`, `bottom`, `glass`, `box` |
| `BOTTLE_SURFACE_FRAME_TYPE` / `parseBottleSurface(value)` | Capture frame type per surface (`glass` → `color`, the others → `label`) and the exact-lowercase surface parser (`null` otherwise) |
| `CaptureFrameRequestSpec` / `CaptureFrameRequestReason` | The next photo the server asks for: `surface`, `frameType`, `prompt`, optional `hint`, `reason` (`need_brand \| need_name \| need_color \| tie_break \| retry_quality`), `optional`. Carried as `nextFrame` (`null` = nothing more to ask) on the start, frame, status, check and (for a `skipSurface` answer) answer responses; present only while `BOTTLE_CAPTURE_ENABLED` is on |
| `CaptureReadSummary` / `CaptureReadField` | What the session has read from its photos so far: `gtin`, `brand` (`name`, `source`, `catalogMatch`), `shadeName`, `shadeNameListed`, `hex` (glass), `finish`, and `newFields` (what the latest photo added). Carried as `readSoFar` on the frame, check and `skipSurface` answer responses; present only while `BOTTLE_CAPTURE_ENABLED` is on |
| `CaptureBrandSource` / `CaptureBrandRef` / `CaptureBrandConflict` | A brand on a session (`brandId` or `null`, `name`, `source` `hint \| barcode \| read`, optional `confidence`); `brandConflict` on check when the typed and read brands disagree |
| `CaptureBrandHintEcho` | `CaptureStartResponse.brandHint`: the user's raw brand text, the matched `brandId` and the canonical (else raw) `name` |
| `CaptureSuggestedShade` | `CaptureCheckResponse.suggestedShade`: best-effort `brandId`/`brandName`/`brandSource`/`shadeName`/`hex`/`finish`/`gtin` (each nullable) to prefill the add form for an unmatched bottle |
| `CaptureCheckCandidate` extras | Optional `brandId` and `colorDistance` (OKLAB, glass photo hex ↔ display hex, when a glass hex exists) |
| `CaptureAnswerRequest` extras | `answer` is optional; `skipSurface?: BottleSurface` skips the photo of that surface (bottle flow only) |

### `types/palette.ts`

| Type | Description |
|------|-------------|
| `HarmonyType` | Search harmony selector values: `"similar" \| "complementary" \| "split-complementary" \| "analogous" \| "triadic" \| "tetradic" \| "monochromatic"` |
| `PaletteHarmonyType` | Harmony-only subset excluding `"similar"` |
| `PaletteSuggestion` | Auto-detected harmony result for 2+ anchor colors (`confidence`, `sourceHex`, `targetHexes`, `completionHexes`) |
| `HueFamily` | Gap-analysis hue bins: reds, oranges/corals, yellows/golds, greens, blues/teals, purples/violets, pinks/magentas, neutrals |
| `LightnessBand` | Gap-analysis lightness bins: `dark \| dark-medium \| medium \| medium-light \| light` |
| `CollectionGapCell` | Count per hue/lightness cell |
| `CollectionGapAnalysis` | Structured gap-analysis output (`cells`, `missing`, `underrepresented`) |
| `GapSquaresResponse`, `GapCellSupply` | `GET /api/catalog/gap-squares`: per gap cell key, how many shades the caller could add (`available`) and how many of those have a measured color (`measured`) |
| `NearestColorsResponse`, `NearestColorMatch`, `NEAREST_COLORS_MAX` | `GET /api/catalog/nearest-colors`: per color asked for (at most 128), the nearest measured polish the caller does not own or have on the destash list, and its OKLAB distance, or null (#1040) |

### `types/color-match.ts`

| Type | Description |
|------|-------------|
| `MatchConfidence` | `"high" \| "medium" \| "low"` — bucketed OKLAB distance (thresholds in Functions `lib/color-match.ts`) |
| `MatchScope`, `MATCH_SCOPES`, `isMatchScope(value)` | `"owned" \| "wishlist" \| "catalog"` — which shades match-image ranks (#105; default `owned`) |
| `ExtractedColor` | Dominant image color: uppercase `hex` + pixel `fraction` (0–1) + `kind` (`PaletteColorKind`, always set by the API) |
| `PolishImageMatchRequest` | Body for `POST /api/polishes/match-image`: `image` (base64 data URL), optional `maxColors` (1–10), `limit` (1–50), `perColorLimit` (1–20), `scope`, `finishes`, `families`, `excludeSkinTones`, `excludeBackground`, `preferVibrant` |
| `PolishMatch` | `{ polish, matchedColor, distance, confidence }` — one polish matched to an extracted color |
| `ColorMatchGroup` | `{ hex, matches }` — one extracted color's own top matches |
| `PolishImageMatchResponse` | `{ extractedColors, matches, colorMatches, candidateCount, scope }` |

### `types/dupes.ts` (dupe finder, #265)

| Type | Description |
|------|-------------|
| `FinishCompatibility` | `"same" \| "compatible" \| "different" \| "unknown"` — how two shades' finishes relate (rule in `color/dupes.ts`) |
| `DupeGrade` | `"high" \| "medium"` — a dupe, or only similar (`low` is never returned) |
| `PolishDupe` | One owned dupe: `shadeId`, `brand`, `name`, `finishes`, `displayHex` + `displayHexSource`, OKLAB `distance`, `colorGrade` (distance only), final `grade`, `finishCompatibility` |
| `PolishDupesTarget` | The shade the dupes were computed for: `shadeId`, `displayHex` (null = no usable hex), `displayHexSource`, `finishes` |
| `PolishDupesResponse` | `GET /api/polishes/{id}/dupes`: `{ target, dupes, dupeCount, highCount, candidateCount }` (`dupes` capped by `limit`, counts are not) |
| `PolishDupesBatchRequest` | `POST /api/polishes/dupes` body: `{ shadeIds }` (≤ `DUPE_LIMITS.batchMaxShadeIds`) |
| `PolishDupeHint` | Compact list-row hint: `{ shadeId, best, dupeCount, highCount }` |
| `PolishDupesBatchResponse` | `{ results: Record<shadeId, PolishDupeHint>, candidateCount }`; missing/invisible ids are omitted |

### `types/ingestion.ts`

| Type | Description |
|------|-------------|
| `IngestionSourceName` | Allowed generated source names for connector ingestion jobs (OpenBeautyFacts, MakeupAPI, HoloTacoShopify, Shopify sources, CosIng, etc.) |
| `ConnectorProtocol` | Connector protocol group: `"Shopify" \| "OpenBeautyFacts" \| "MakeupAPI" \| "GS1" \| "ProductFeed" \| "SitemapJsonLd" \| "WooCommerce" \| "BigCartel" \| "Custom"`; generated per source into `SOURCE_PROTOCOL_MAP` from the source-name suffix (`Shopify`, `Feed`, `Sitemap`, `WooCommerce`, `BigCartel`) |
| `IngestionJobStatus` | Job lifecycle status: `queued \| running \| succeeded \| failed \| cancelled` |
| `INGESTION_STORE_CLOSED_STAGE` / `isStoreClosedIngestionJob` | `metrics.pipeline.stage` (`store_closed`) of a job whose store was closed or locked (#529; status `succeeded`), and the check the admin views use to label it "Store closed" |
| `IngestionLogLevel` | Job log level: `debug \| info \| warn \| error` |
| `IngestionLogEntry` | One job log line in `metrics.logs`: `{ ts, level, msg, data? }`; the single omission marker also carries `omitted` |
| `IngestionLogOmission` | Roll-up on the marker entry of a bounded job log: `{ count, byLevel, firstTs?, lastTs? }` for the lines dropped between the start of the run and the newest lines |
| `IngestionJobRunRequest` | Request payload for `POST /api/ingestion/jobs` (includes optional `recentDays`, `materializeToInventory`, `detectHexFromImage`, `overwriteDetectedHex`, and `exhaustive` for full-catalog pulls) |
| `BulkIngestionRequest` | Request payload for `POST /api/ingestion/bulk` (`sources: IngestionSourceName[]`, optional `options` for `materializeToInventory`, `detectHexFromImage`, and `overwriteDetectedHex`) |
| `BulkIngestionResponse` | Bulk run response: `{ enqueued: number, jobs: IngestionJobRecord[], skipped?: { source, reason: "already_running", jobId }[], failed?: string[] }` (`skipped`: sources with a job still queued or running, #532; `failed`: sources whose job could not be put on the queue) |
| `IngestionJobRecord` | Ingestion job summary payload (source, status, timestamps, metrics, error) |
| `IngestionJobRunResponse` | Job-trigger response wrapper: `{ job }` |
| `IngestionJobListResponse` | Job list payload: `{ jobs, total }` |

### `types/nail-photo.ts`

| Export | Description |
|--------|-------------|
| `NailPhoto` | Private on-nail photo for one inventory item (#270): `inventoryItemId`, `shadeId`, `imageUrl` (owner-scoped `/api/images/v3.*` URL only, `null` if it cannot be signed; fetch with the bearer token, e.g. web `PrivateImage`), `contentType` (re-encoded, `image/jpeg`), `width`, `height`, `sizeBytes`, `createdAt`, `updatedAt` |
| `NailPhotoResponse` | `GET`/`PUT /api/inventory/{inventoryItemId}/nail-photo` payload: `{ photo: NailPhoto \| null }` |
| `NailPhotoUploadRequest` | `PUT` body: `{ image }` — a base64 data URL |
| `NAIL_PHOTO_ACCEPTED_TYPES` / `NailPhotoUploadType` | Accepted upload types: `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif` (HEIC only when the server can decode it, else 415) |
| `NAIL_PHOTO_MAX_UPLOAD_BYTES` | Largest decoded upload the API accepts (8 MB) |
| `NAIL_PHOTO_MAX_EDGE` | Longest edge (px) the server stores (2048; larger photos are downscaled) |

### `types/bottle-eval.ts`

Admin bottle eval samples (`/api/bottle-eval-admin/*`): a labeled bottle (catalog shade, or brand + shade text when not in the catalog) with photos of its surfaces, kept as ground truth for bottle recognition.

| Export | Description |
|--------|-------------|
| `BOTTLE_SURFACES` / `BottleSurface` / `BOTTLE_SURFACE_FRAME_TYPE` / `parseBottleSurface` | Moved to `types/capture.ts` (still exported from the package root) |
| `BOTTLE_EVAL_MAX_FRAMES` / `BOTTLE_EVAL_MAX_TEXT_LENGTH` / `BOTTLE_EVAL_MAX_NOTES_LENGTH` | Limits: 12 frames per sample, 200 chars for `brandText`/`shadeText`, 1000 for `notes` |
| `BottleEvalSampleRequest` | `POST /api/bottle-eval-admin/samples` body: `shadeId`, or both `brandText` and `shadeText`; optional `notes` |
| `BottleEvalFrameRequest` | `POST /api/bottle-eval-admin/samples/{id}/frames` body: `{ surface, image }` (base64 data URL) |
| `BottleEvalFrame` / `BottleEvalSample` | Stored frame (`surface`, `frameType`, owner-scoped `v3` `imageUrl` or `null`, size) and sample (`shadeId`, `brand`, `shadeName`, `inCatalog`, `notes`, `frames`, creator, `createdAt`) |
| `BottleEvalSampleResponse` / `BottleEvalSampleListResponse` | `{ sample }` and `{ samples, total, nextCursor }` |
| `BottleEvalFrameAddResponse` | `POST /api/bottle-eval-admin/samples/{id}/frames` response: `BottleEvalSampleResponse` plus the new frame's `frameId` |
| `validateBottleEvalSampleInput(body)` / `BottleEvalSampleInput` | Pure request validator: trims, enforces the lengths and the shadeId-xor-text rule (`shadeId` a digits-only string or positive integer), blank `notes` → `null`; returns `{ kind: "catalog", … }` or `{ kind: "external", … }`, throws `BottleEvalValidationError` |

### `types/reference.ts`

| Type | Description |
|------|-------------|
| `FinishType` | Reference finish row contract (`finishTypeId`, `name`, `displayName`, `description`, `sortOrder`, `family` (`FinishFamily \| null`, #320), audit fields); `FinishTypeCreateRequest` / `FinishTypeUpdateRequest` take an optional `family` (`null` clears) |
| `HarmonyType` | Reference harmony row contract (`harmonyTypeId`, `name`, `displayName`, `description`, `sortOrder`, audit fields) |
| `FinishTypeCreateRequest` / `FinishTypeUpdateRequest` | Request payloads for admin finish create/update endpoints |
| `FinishTypeInUseResponse` | `409` body of `DELETE /api/reference-admin/finishes/{id}` when the finish type is still in use (`error`, `code: "FINISH_TYPE_IN_USE"`, `finishTypeId`, `name`, `shadeCount`, `normalizationCount`) |
| `FinishTypeUpdateResponse` / `FinishTypeRenameSummary` | `200` body of `PUT /api/reference-admin/finishes/{id}`: the `FinishType` plus `rename` (`previousName`, `shadeCount`, `normalizationCount`, `aliasCreated`) when `name` changed |
| `FinishTypeNameTakenResponse` | `409` body of that `PUT` when another finish type already has the new name, compared case-insensitively (`error`, `code: "FINISH_TYPE_NAME_TAKEN"`, `finishTypeId`, `name`, `requestedName`, `conflictingFinishTypeId?`, `conflictingName?`) |
| `HarmonyTypeCreateRequest` / `HarmonyTypeUpdateRequest` | Request payloads for admin harmony create/update endpoints |
| `FinishNormalization` | Alias mapping row (`sourceValue` → `normalizedFinishName`) with audit fields |
| `FinishNormalizationCreateRequest` / `FinishNormalizationUpdateRequest` | Request payloads for admin finish-normalization create/update endpoints |
| `FinishNormalizationListResponse` | Response wrapper for finish normalization list endpoint |
| `FinishTypeListResponse` | Response wrapper for finish list endpoint |
| `HarmonyTypeListResponse` | Response wrapper for harmony list endpoint |
| `IngestionJob` | Jobs-tab oriented ingestion job row shape (status/timing/error/processed count, pipeline `stage`) |
| `AdminJobsListResponse` | Admin jobs page/list payload wrapper (`jobs`, `total`, `page`, `pageSize`) |

Export note:
- `HarmonyType` is already used by `types/palette.ts` for palette selection values.
- `types/reference.ts` harmony row type is re-exported from package root as `ReferenceHarmonyType`.
- These reference contracts are consumed by the web `use-reference-data` hook for API-backed finish/harmony option loading with fallback support.

### `admin/sources-admin.ts` (admin Sources tab rules)

| Export | Description |
|--------|-------------|
| `deriveSourcePermission({ metadata, enabled, fetchable, kind? })` | Returns `{ permission, stored }`. A non-fetchable source is `not_needed`. A stored `metadata.permission` wins (malformed fields are dropped); otherwise written permission in `verification` is granted (images allowed when `metadata.imagesPermitted` says so, else only for a brand store, `kind` defaults to `brand`), `termsScrapingClause === false` is not needed, anything else is not asked |
| `isPermissionOk(status)` | `granted` or `not_needed`: turning the source on needs no `override` |
| `classifyBrandSupply(ownStores, retailers)` | `own`, `retailer`, `both` or `none` for the Supplied by filter |
| `sourceDisplayName(name)` | `HypnoticPolishShopify` → "Hypnotic Polish": strips the connector suffix and splits camel case |
| `SOURCE_RUN_DEFAULTS` | The options a Run from the Sources tab sends: exhaustive, materialize to inventory, detect hex from image, no overwrite of detected hex, `page: 1`, `pageSize: 100` |

Tested in `src/admin/sources-admin.test.ts`.

## Utilities

### `color/oklab.ts`

Pure, dependency-free OKLAB color math shared by the web app (`apps/web/src/lib/color-utils.ts` re-exports it) and Azure Functions (`packages/functions/src/lib/color-match.ts`), so perceptual distances are identical on client and server. Euclidean OKLAB distance: black↔white ≈ 1.0, ~0.02 ≈ just-noticeable difference.

| Export | Description |
|--------|-------------|
| `OKLab` | `{ L, a, b }` OKLAB coordinates |
| `rgbToOklab(rgb)` | 0–255 sRGB `{ r, g, b }` → OKLAB |
| `hexToOklab(hex)` | `#RRGGBB` / `RRGGBB` → OKLAB |
| `oklabDistance(a, b)` | Euclidean distance between two OKLAB colors |
| `colorDistance(hex1, hex2)` | OKLAB distance between two hex colors |
| `oklabToRgb(oklab)` | OKLAB → 0–255 sRGB `{ r, g, b }` (gamut-clipped per channel) |
| `rgbToHexString(rgb)` | 0–255 sRGB `{ r, g, b }` → uppercase `#RRGGBB` |
| `oklabToHex(oklab)` | OKLAB → uppercase `#RRGGBB` (gamut-clipped) |
| `undertone(hex)`, `warmthScore(oklab)`, `UNDERTONES`, `UNDERTONE_LIMITS`, `Undertone` (`color/undertone.ts`) | Warm / cool / neutral lean of a color; the API's `?tone=` SQL is built from the same limits |
| `clampOklchToSrgb(L, C, h)`, `clampChromaToSrgb`, `isOklchInSrgb` (`color/gamut.ts`) | Gamut mapping: binary-search chroma down at the same L and h until the color is inside sRGB, returns OKLAB. Use instead of `oklabToHex` clipping when generating hexes from OKLCH (clipping shifts hue, e.g. dark yellows toward orange) |

Pinned-distance tests in `packages/functions/tests/color-match.unit.test.cjs` and `apps/web/src/lib/color-utils.test.ts` guard against numeric drift.

## Adding New Types

1. Create or edit a file in `src/types/`
2. Re-export from `src/index.ts`:
   ```ts
   export * from "./types/my-new-type";
   ```
3. Build: `npm run build --workspace=packages/shared`
4. Other packages can immediately import the new types

## Build

```bash
npm run build --workspace=packages/shared    # tsc → dist/
npm run typecheck --workspace=packages/shared # tsc --noEmit
npm run test --workspace=swatchwatch-shared    # node:test unit tests (src/**/*.test.ts via tsx; harmonies, Pair it, Looks, gaps)
```

**Important:** You must build this package before other packages can resolve its types. The `main` and `types` fields in `package.json` point to `dist/`.
