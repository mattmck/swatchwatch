# SwatchWatch mobile (Expo)

The iOS / Android app: Expo SDK 58 (React Native 0.88, React 19.3, new architecture) with
Expo Router. It talks to the same Azure Functions API as the web app, with the same auth
token, the same `swatchwatch-shared` types and the same color palette.

| Collection | Polish detail | Search | Rapid Add | Verdict | Profile |
|---|---|---|---|---|---|
| ![Collection](docs/screenshots/collection-dark.jpg) | ![Detail](docs/screenshots/polish-detail.jpg) | ![Search](docs/screenshots/search.jpg) | ![Rapid Add](docs/screenshots/rapid-add.jpg) | ![Verdict](docs/screenshots/rapid-add-verdict-owned.jpg) | ![Profile](docs/screenshots/profile.jpg) |

| Home + Pick for me | Mani log | Log a mani | Near-dupe verdict | Offline (saved copy) |
|---|---|---|---|---|
| ![Home](docs/screenshots/home-pick.jpg) | ![Mani log](docs/screenshots/mani-log.jpg) | ![Sheet](docs/screenshots/log-mani-sheet.jpg) | ![Near-dupe](docs/screenshots/verdict-near-dupe.jpg) | ![Offline](docs/screenshots/collection-offline.jpg) |

Native iOS 27 simulator (Xcode 27, iPhone 18 Pro, dev bypass against the local API): sign-in → Collection with Home panel; the camera permission prompt with the Info.plist text; a shutter photo uploaded as a `barcode` frame; and the check's "not in the catalog" verdict (the simulator's virtual camera sees a black frame, so a real scan needs a device).

| Collection | Camera permission | Frame sent | Check result |
|---|---|---|---|
| ![iOS collection](docs/screenshots/ios-collection.jpg) | ![Permission](docs/screenshots/ios-camera-permission.jpg) | ![Frame sent](docs/screenshots/ios-rapid-add-frame-sent.jpg) | ![Not found](docs/screenshots/ios-rapid-add-not-found.jpg) |

Simulator walk of the screens added since (2026-10-23, same setup; no crashes or layout defects found, light and dark):

| Filters (#430) | Looks (#423) | Gaps (#429) | Gaps, dark | Insights (#425) |
|---|---|---|---|---|
| ![Filters](docs/screenshots/ios-collection-filters.jpg) | ![Looks](docs/screenshots/ios-looks.jpg) | ![Gaps](docs/screenshots/ios-gaps.jpg) | ![Gaps dark](docs/screenshots/ios-gaps-dark.jpg) | ![Insights](docs/screenshots/ios-insights.jpg) |

| Wear history (#427) | Shelf (#431) | Manual add (#424) |
|---|---|---|
| ![Wear history](docs/screenshots/ios-detail-wear-history.jpg) | ![Shelf](docs/screenshots/ios-rapid-add-shelf.jpg) | ![Manual add](docs/screenshots/ios-manual-add.jpg) |

(The other screenshots are from the Expo web preview against a local Functions host in dev-bypass mode; the
camera itself only runs on a device.)

## Run it

```bash
npm run setup                 # once, from the repo root
cp apps/mobile/.env.example apps/mobile/.env.local
npm run dev:functions         # API on http://localhost:7071/api (AUTH_DEV_BYPASS=true locally)
npm run dev:mobile            # builds shared types, then `expo start`
```

Native iOS builds need full Xcode (`xcode-select -s /Applications/Xcode.app/Contents/Developer`) and CocoaPods (`brew install cocoapods`). The Xcode 27 SDK requires the UIKit scene lifecycle (without it the app is killed at launch with "UIScene life cycle is required"); Expo SDK 58 includes it in the project template, so no config plugin is needed.

iOS builds use Expo's precompiled module binaries (the generated `Podfile` sets `EXPO_USE_PRECOMPILED_MODULES=1`). Each binary is compiled against the `expo-modules-core` that was current when that module version was published, so keep the Expo packages in step with `expo` (`npx expo install --check` from `apps/mobile`; `react-native-web` is deliberately newer than Expo's pick). If `expo` falls behind, `expo-modules-core` is older than the modules expect and the app dies at launch with dyld `Symbol missing … ExpoModulesCore` (seen with `expo` 58.0.19 / core 58.0.26 against `expo-camera` 58.0.15). Building everything from source (`EXPO_USE_PRECOMPILED_MODULES=0`) is no way out: the Xcode 27.2 Swift compiler crashes on `ExpoModulesCore`. For a Release build, `pod install` with `EXPO_PRECOMPILED_FLAVOR=release` (and `LANG=en_US.UTF-8`, or CocoaPods fails on a Unicode error).

Then press `i` (iOS simulator), `a` (Android emulator) or `w` (web preview), or scan the QR
code with a development build. Useful variants, run from `apps/mobile`:

```bash
npx expo run:ios              # native dev build on the iOS simulator (needs Xcode)
npx expo run:android          # native dev build on an emulator (needs Android Studio)
npx expo start --web          # browser preview (no camera; API must allow the origin, see below)
```

If `run:ios` fails at "Installing CocoaPods" with `Unicode Normalization not appropriate for ASCII-8BIT`, the shell has no UTF-8 locale; run it as `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npx expo run:ios` (CocoaPods needs it). After a new native dependency lands (e.g. `expo-document-picker`), rerun `run:ios` so the app is rebuilt; a Metro reload is not enough. The photo picker in the simulator shows its Photos library, so `xcrun simctl addmedia <udid> image.jpg` gives Rapid Add's "Choose a photo" something to pick.

`ios/` and `android/` are generated by `expo prebuild` (continuous native generation) and are
gitignored; change native settings in `app.json` instead.

Checks (also run in CI's **Mobile** job, which also bundles both platforms with `expo export`):

```bash
npm run lint --workspace=apps/mobile
npm run typecheck --workspace=apps/mobile
npm run test --workspace=apps/mobile      # node:test: the logic in src/lib, and screens in tests/
```

`tests/*.test.tsx` render the app's screens: `screens.test.tsx` their loading, empty, error and saved-copy states,
the others (`looks`, `manis`, `add`, `search`, `writes`) the rules shared with the web (#1043). They run in plain Node: React Native Web on `happy-dom` (`tests/setup.ts`), with the
real API client and saved copies, and only `fetch`, navigation and native modules replaced. They check what a
screen says, asks for and sends (`screen.bodies("POST /manicures")`), not how it looks on a phone. Rows and `inApp()`
are in `tests/fixtures.tsx`; `answerQuestions(true, false)` answers what the app asks. `behindAnotherScreen()` puts the screen under another one,
lets something happen there, and comes back. Never pass an element to an assertion (`assert.equal(screen.button(x),
undefined)`): printing it on a failure takes minutes, so compare with `=== undefined` first.

## Configuration (`.env.local`)

Only `EXPO_PUBLIC_*` variables reach the app; Expo inlines them at bundle time, so they are
public and must never hold secrets. Restart the bundler after changing them.

| Variable | Default | Meaning |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | `http://localhost:7071/api` | Functions API base URL. On the Android emulator `localhost` is rewritten to `10.0.2.2`; on a phone use your computer's LAN address. |
| `EXPO_PUBLIC_WEB_URL` | — | Origin of the web site (`https://…`, no path) whose `/privacy/` and `/terms/` pages Profile opens. Unset, or not a plain http(s) origin = both entries are hidden. `localhost` is rewritten on the Android emulator like the API's. |
| `EXPO_PUBLIC_CONTACT_EMAIL` | — | Address "Send feedback" on Profile writes to (same rules as the web's `NEXT_PUBLIC_CONTACT_EMAIL`). Unset, or not one plain address = the entry is hidden. |
| `EXPO_PUBLIC_AUTH_DEV_BYPASS` | unset | `true` = dev bypass (`Bearer dev:<id>`). Unset = dev bypass in development builds that have no Entra settings. `false` = off. |
| `EXPO_PUBLIC_AUTH_DEV_USER_ID` | `1` | User id for the dev-bypass token. |
| `EXPO_PUBLIC_B2C_TENANT` | — | Tenant subdomain (same value as the web's `NEXT_PUBLIC_B2C_TENANT`). |
| `EXPO_PUBLIC_B2C_TENANT_ID` | — | Tenant GUID (External ID authority). |
| `EXPO_PUBLIC_B2C_CLIENT_ID` | — | App registration client id (the web's). |
| `EXPO_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY` | — | User flow; a `B2C_1_…` name selects legacy B2C, anything else is sent as `p=` to External ID. Unset with a tenant id = External ID without `p`. |
| `EXPO_PUBLIC_B2C_API_SCOPE` | `api://<client-id>/access_as_user` | API scope(s), space separated. |

The web preview (`expo start --web`, port 8081) calls the API from the browser, so the
Functions host must allow that origin: add `http://localhost:8081` to `CORS_ALLOWED_ORIGINS`
in `local.settings.json`. Native builds are not subject to CORS.

## Auth

`src/auth/auth-provider.tsx` has the same three modes as the web (`AUTH_MODE` in
`src/config/env.ts`):

- **Dev bypass** — the sign-in screen's "Continue as dev user" sends `Authorization: Bearer
  dev:<id>` to `POST /api/auth/validate`; the session is stored and re-validated on launch.
  Needs the local Functions host with `AUTH_DEV_BYPASS=true` (never works against Azure).
- **Entra External ID** — authorization code + PKCE with `expo-auth-session` against the same
  tenant and app registration as the web (`https://<tenant>.ciamlogin.com/<tenant-id>/v2.0`: the
  tenant name as the host, so the sign-in page and saved passwords match the web, never the GUID host;
  scopes `openid profile offline_access api://<client-id>/access_as_user`), so the access token
  has the web's shape. Tokens live in the Keychain / Keystore (`expo-secure-store`), the access
  token is refreshed a minute before it expires, and every new session is checked with
  `/api/auth/validate` (a suspended account gets the API's message).
- **Not configured** — neither of the above; the sign-in screen says which variables to set.

### Redirect URI to register (owner action)

Sign-in needs one redirect URI added in the External ID tenant (Entra admin center → App
registrations → the web app's registration → Authentication → **Add a platform → Mobile and
desktop applications**):

```
swatchwatch://auth
```

That is `makeRedirectUri({ scheme: "swatchwatch", path: "auth" })` for development and store
builds (`scheme` in `app.json`). No new app registration or client secret is needed: the app is
a public client using PKCE. Expo Go uses a per-network `exp://<ip>:8081/--/auth` URI that can't
be registered reliably, so test sign-in with a development build (`npx expo run:ios`). The same
registration must keep exposing the `access_as_user` scope the web already uses.

## Building for TestFlight

`eas.json` has two EAS Build profiles. Its `env` values are compiled into the app, so they are
public: never put a secret there.

| Profile | Distribution | Points at |
|---|---|---|
| `preview` | internal (registered devices only) | dev API, `dev.swatchwatch.app`, `devswatchwatch` tenant |
| `production` | App Store / TestFlight | prod API, `www.swatchwatch.app`, `prodswatchwatch` tenant |

Both use the bundle id `app.swatchwatch.mobile`, so installing one replaces the other. Dev bypass
is off in both. The build stops at the start while a value the chosen profile uses is still
`REPLACE_WITH_…` (`eas-build-pre-install`); `eas-build-post-install` builds `packages/shared`,
whose `dist` is not in git.

Owner's steps, in order (run commands from `apps/mobile`):

1. **Accounts:** join the Apple Developer Program, create an Expo account, and create the App Store
   Connect app record with the bundle id `app.swatchwatch.mobile`. If Apple says the id is taken,
   change it in `app.json` before the first build.
2. **Expo project:** `npx eas-cli@latest login`, then `npx eas-cli@latest init`. It writes
   `extra.eas.projectId` to `app.json`; commit that.
3. **Placeholders in `eas.json`:**
   - `REPLACE_WITH_PROD_FUNCTION_APP_HOST`: the prod Function App's default hostname (Azure portal →
     Function App → Overview), without `https://`.
   - `REPLACE_WITH_PROD_TENANT_ID`: `gh variable get NEXT_PUBLIC_B2C_TENANT_ID --env prod`.
   - `REPLACE_WITH_PROD_WEB_CLIENT_ID`: Application (client) ID of the "SwatchWatch" app registration
     in the prod tenant.
   - `REPLACE_WITH_DEV_WEB_CLIENT_ID` (only for `preview`): the same for "SwatchWatch Dev" in the dev tenant.
   - Optional: once a contact address is chosen, add `EXPO_PUBLIC_CONTACT_EMAIL` to both profiles.
     Until then "Send feedback" is hidden.
4. **Redirect URI:** register `swatchwatch://auth` on the prod app registration (see
   [Redirect URI to register](#redirect-uri-to-register-owner-action); Terraform can do it, see
   `infrastructure/README.md` → External ID app registration). Dev already has it.
5. **Build:** `npx eas-cli@latest build --platform ios --profile production`. Let EAS create the
   signing credentials when it asks.
6. **Submit:** `npx eas-cli@latest submit --platform ios --profile production`, then add testers in
   App Store Connect → TestFlight.

For a `preview` build, register each iPhone first with `npx eas-cli@latest device:create`, then
build with `--profile preview`.

**Build number:** EAS keeps it (`appVersionSource: "remote"`) and `autoIncrement` raises it on every
production build, so `app.json` has no `ios.buildNumber` and there is nothing to bump by hand. To set
it, run `npx eas-cli@latest build:version:set`. Change the user-facing `version` in `app.json` for a
new release.

**Export compliance:** `ios.config.usesNonExemptEncryption: false` in `app.json` says the app uses only
exempt encryption (HTTPS through the operating system). Review it if a library that brings its own
encryption is added.

## Structure

```
src/
  app/                    Expo Router routes (mirror the web's route groups)
    _layout.tsx           providers + Stack.Protected: (app) when signed in, sign-in otherwise (each guard sets `redirectTo`: the default fallback is `/auth`, which redirects into `(app)` and looped)
    sign-in.tsx
    (app)/_layout.tsx     stack over the tabs (detail, add a polish, match, looks, gaps, insights, import, account), drawn once the kept features were read
    (app)/(tabs)/         Collection (index), Search, Add (Rapid Add), Manis (while the mani log is on), Profile
    (app)/polishes/[id].tsx   polish detail (web /polishes/detail?id=); owned polishes show `WearHistory` (newest 5 manis, "See all" → Manis tab with `?shade=<id>`; thumbnails via the in-memory private image loader only); "My details" card (rating, notes, "Paid $12.00 · 2026-03-04") with an **Edit details** sheet (`components/edit-details-sheet.tsx`, `lib/polish-edit.ts`: status (what the status buttons offer), bottles for owned and Destash (a polish from the wishlist or the archive starts at 1, with a note), rating, notes, price with locale-safe parsing + currency chips defaulting to the last used or device locale, validated `YYYY-MM-DD` date; optimistic `PUT /polishes/{id}` with rollback, brand/shade/finishes/color read-only because the catalog is shared, except for the caller's own private shade (`ownSubmitted` on the polish response, #224), where they are editable (a rename keeps the shade id on the server; a name another shade already has answers `409 shade_identity_taken`, shown under the name field with the draft kept) with the add form's finish chips and color picker (`FinishField`/`ColorField` in `components/polish-form-fields.tsx`); a saved rating or purchase date is cleared with a Clear button, sent as `null`)
    (app)/polishes/new.tsx    manual Add a polish (web /polishes/new)
    (app)/match.tsx       Match to Collection (web /polishes/match)
    (app)/looks.tsx       Looks (web /polishes/looks)
    (app)/gaps.tsx        Collection gaps heatmap (web /polishes/gaps)
    (app)/insights.tsx    Insights: collection stats + export (web /dashboard panels, /polishes Export)
    (app)/import.tsx      CSV import wizard (web /polishes/import)
    (app)/account.tsx     Delete account (web /account and its dialog)
  api/client.ts           typed API client (mirrors apps/web/src/lib/api.ts)
  auth/                   auth provider, token holder, Entra config, secure storage
  components/             UI primitives, swatch, polish row, verdict card, frame strip,
                          private image, nail photo section, log-a-mani sheet,
                          collection filter bar, export sheet, edit-details sheet, look sheets,
                          feature gate (`feature-gate.tsx`), camera / photo errors (`photo-error.tsx`)
  config/env.ts           EXPO_PUBLIC_* config and auth-mode resolution
  lib/                    pure logic (+ *.test.ts): status rules, Rapid Add state, add guard,
                          photo match palette rules, private image URLs and memory cache,
                          photo picking (`pick-photo.ts`, camera/library → `prepareJpeg`),
                          color search (By color), Goes with, brand list price line
                          for the buy link (`buy-price.ts`), the words for thermals (`thermal.ts`, #1070), storage places (`place.ts`, `use-storage-places.ts`, #1117), import file reading (`read-import-file.ts`),
                          wishlist value (`use-wishlist-value.ts`), polish edit (`polish-edit.ts`),
                          the Profile entries (`account-menu.ts`, `feedback.ts`, `web-pages.ts`),
                          account deletion (`account-deletion.ts`),
                          feature flags (`feature-flags.ts`: `useFeatureFlags()` reads `bottleCapture`
                          and the share flags from `GET /api/config/flags` via `getFeatureFlags()` in
                          `src/api/client.ts`, fetched once per launch and cached in `api-cache`;
                          a failure keeps the cached flags, else all off),
                          user-facing features (`use-user-features.ts`, `user-features-store.ts`,
                          `entry-points.ts`; see Features), the step after every write
                          (`collection-writes.ts`, `collection-events.ts`, `use-collection-changes.ts`),
                          one write path for a status or a bottle count (`polish-write.ts`, `status-change.ts`,
                          `use-polish-status.ts`, `off-wishlist.ts`), the Undo of a
                          status button (`status-undo.ts`), what an add came to (`saved-message.ts`),
                          what may stop an add and what is only said (`dupes.ts`, `add-guard.ts`),
                          saved looks and their names (`use-saved-looks.ts`, `look-names.ts`,
                          `look-name-store.ts`, `saved-look-view.ts`), colors in words (`color-words.ts`),
                          one mani per intention (`log-mani.ts`, `quick-log.ts`), deleting one
                          (`fresh-mani.ts`), the mani list
                          (`mani-list.ts`), temporary photo files (`temp-photos.ts`)
  theme/theme.tsx         light/dark theme from the shared design tokens
```

### Features (#991)

Looks, Photo Match, the gap map, the mani log, stats, adding by hand and storage places are switched in the web admin page
(`/admin?tab=features`, #969). The app asks `GET /config/flags` as the signed-in person and reads the answer with
`useUserFeatures()` / `useEntryPoints()`:

- The last answer is kept per user on the device, so the app opens right while offline. It is asked again on
  opening, on every return to the app (at most every 15 s) and once a minute in front. Sign-out forgets it, and
  another account never sees it. A feature this version does not know counts as off.
- `src/lib/entry-points.ts` lists every link, tile and text that leads to or names a feature, and
  `entry-points.test.ts` pins what each switch hides. A new one gets a row there.
- The screen of a feature that is off, opened by a link, says "This isn't available yet" with a way back
  (`components/feature-gate.tsx`); before the first answer it shows a spinner instead. An open "Log a mani" sheet stays until it is
  closed or saved (`useFeatureHold`), so switching the mani log off loses no draft; a mani saved then is confirmed in
  the sheet before the screen goes.

| Feature | Screen | What else it covers |
|---|---|---|
| `looks` | `/looks` | Home's Looks button, "Looks with this polish" on a polish |
| `photoMatch` | `/match` | its buttons on Search and Add |
| `gapMap` | `/gaps` | Home's Collection gaps button, its mention in the finished getting-started card |
| `maniLog` | `/manis` (tab) | logging on Home, Looks and a polish; "Mark tried", worn line, wear history and **nail photo** on a polish; the Untried preset, filter and badges; the wear reasons of Pick for me; the wear panels of Insights |
| `stats` | `/insights` | Home's Insights button; the Untried tile needs `maniLog` too |
| `manualAdd` | `/polishes/new` | "Can't find it? Add it manually" on Search. A bottle handed over by a scan (`capture`, `barcode`, `brand` or `name`) always opens |
| `storagePlaces` | (none) | "Lives in" on a polish, the Place filter of the Collection, and the place on rows, look steps, photo matches and Pick for me (#1117) |

| Route | Screen | API |
|---|---|---|
| `/sign-in` | Sign-in (per auth mode); "Set up your account" for a sign-in without one | `POST /auth/validate`, `POST /account` |
| `/` (tab) | Collection: Home panel (owned / wishlist / untried counts; untried and its share are about color polishes and toppers only, Pick for me, one-tap Log today's mani with Undo, and the getting-started checklist below 5 owned; each with the feature it belongs to), status presets (owned, untried, wishlist, destash, archived, all), collapsible filter bar (color family chips, Category chips, Place chips (each place, "No place") on the owned and destash presets while `storagePlaces` is on (#1117), Untried toggle, sort: recently added / brand / name / finish / rating, active count + Clear), filter, infinite scroll, pull to refresh; deep links use the web's param names (`/?family=red&untried=1&category=topper&status=wishlist&sort=brand`, `/?place=<id>` or `none`); topper rows show a neutral swatch and non-color rows a category chip; empty views use `EmptyState` (empty collection: Browse the catalog / Import / Scan; filtered-empty: "No polishes match these filters" + Clear filters; empty wishlist: Browse the catalog); the Wishlist preset adds a value line under the count (brand list-price total per currency, polishes without a price counted, "as of" hint; all wishlist rows fetched once and cached per user as slim price fields, `src/lib/use-wishlist-value.ts`) | `GET /polishes?status=&untried=&family=&category=&place=&sortBy=&sortOrder=&search=`, `GET /polishes` (all owned, for the pick), `GET /storage-places`, `POST /manicures`, `GET` then `DELETE /manicures/{id}` (Undo) |
| `/manis` (tab) | Mani log newest first with private photo thumbnails, Log a mani sheet (owned polishes with roles, date, notes, optional photo), the look a mani was logged from ("Look: …"); Delete works at once, with Undo in a bar under the list, unless the mani could not come back as it was (a photo, a polish not owned any more): then it asks first (`src/lib/fresh-mani.ts`); `?log=<shadeId>` opens the sheet with that polish (or says why not), `?shade=<id>` limits the list to one polish and never shows other manis (`src/lib/mani-list.ts`) | `GET/POST/PATCH/DELETE /manicures`, `PUT /manicures/{id}/photo`; before a delete: `GET /manicures/{id}` and `GET /polishes/{id}` for its polishes |
| `/polishes/[id]` | Detail: swatches, finishes, colors in words with where they come from ("Red, from the brand", "checked by SwatchWatch", "picked by you", "picked by a user", "measured from a photo", "guessed from the name": the shared `knownColors` and `COLOR_SOURCE_WORDS`), status actions, which say how many bottles were saved (from the wishlist or Archived to the collection is one bottle; **Remove from wishlist** leaves it to the API, `src/lib/off-wishlist.ts`: a polish that was somewhere before goes back there, "Back in your collection, 3 bottles"; one that was nowhere is removed, and when it holds something of the user's own the question names what would go), each with an **Undo** beside the line that says where the polish is (`src/lib/status-undo.ts`, #1142: the status, the bottles and the place as they were; refused, with a sentence, when the polish was changed since; also after a status saved in "Edit details", whose other changes stay, #1152), "Lives in: Bin 3" with Change and Undo (`components/place-line.tsx`, while `storagePlaces` is on, #1117), Mark tried, Mark as untried (a color polish or topper with a tried date and no wears), Log today's mani (undo), private nail photo (owned only), what the user owns that is like it ("You own 1 close dupe and 2 similar colors", or only "Similar to 3 you own"), **Looks with this polish** (→ `/looks?with=<id>`, for a color or topper with a known color), **Goes with** (`components/goes-with.tsx`: complementary / analogous / triadic targets from the shared harmony rules, each with the closest owned color polish within `PAIR_MAX_DISTANCE`, else the target swatch + "Find in catalog" → `/search?hex=`), buy link with the brand list price under it ("Brand price $14.00 · as of …" from `buyPrice` / `buyCurrency` / `buyPriceSeenAt`, `src/lib/buy-price.ts`; hidden without both price and currency) | `GET /polishes/{id}`, `GET/POST /storage-places`, `PUT /storage-places/assign`, `PUT /polishes/{id}` (a status or a count with `expected`, 409 `polish_changed`; from "Edit details" also `quantityTyped`), `DELETE /polishes/{id}` (`{ offWishlist, expected, confirmed? }`, 409 `polish_has_details`), `GET /polishes/{id}/dupes`, `GET /polishes?status=owned&category=color`, `POST /manicures`, `GET` then `DELETE /manicures/{id}`, `GET/PUT/DELETE /inventory/{id}/nail-photo` |
| `/search` (tab) | **Text \| By color** switch. Text: catalog search with Add / ♡ Wishlist behind the add guard (#266); fuzzy suggestions when nothing matches. By color (`components/color-search-panel.tsx`, `src/lib/color-search.ts`): 12 OKLCH hues + neutral, named in words, and five lightness steps (no `react-native-svg`), color family chips, owned color polishes (D23) ranked by OKLAB `colorDistance` with HIGH / MEDIUM grade chips (dupe thresholds; a hex guessed from the color name ranks after measured ones and shows "Estimated color" instead of a grade); "Catalog" asks the server for the nearest color polishes in the whole catalog (`?nearHex=`, narrowed only by selected family chips) with Add / ♡, shown in the API's order (`matchesInOrder`; only the fully loaded collection is ranked on the phone) and not before the API has ranked for the color on screen; with fewer than 10 owned matches the catalog is listed too, with a hint. `?hex=C0392B` (with or without `#`) or `?mode=color` opens By color; a new `at=` value makes the same link count again | `GET /polishes?search=`, `GET /catalog/search`, `GET /polishes?category=color&family=&status=owned`, `GET /polishes?category=color&nearHex=&family=`; Add / ♡: `GET /polishes/{id}/dupes`, `GET /polishes/{id}` right before `PUT /polishes/{id}` (with `expected`) |
| `/add` (tab) | Rapid Add (below) | `/capture/*`; card and shelf buttons: `GET /polishes/{id}` right before `PUT /polishes/{id}` (with `expected`); the create card: `POST /polishes` (reads `saved`) |
| `/polishes/new` | Manual **Add a polish** for a bottle the catalog doesn't know (`src/lib/manual-add.ts`): brand, shade name, finish chips from the finish catalog (selection order, first = main; built-in finishes when `/reference/finishes` is unreachable), color (hue chips + neutral and five lightness steps from the By color palette, or a typed hex; optional color name, defaulting to the hex's color family), I own it / Wishlist (status always sent, D5), bottles (owned only), rating, notes. Params `barcode`, `barcodeFormat`, `brand`, `name` prefill it; a scanned barcode is shown read-only and sent so the API remembers it for this user (`user_shade_barcode`). Before saving, an owned polish that the add would add to, as the API says (`GET /polishes-held`, which knows a brand's other names and the finishes, #1127), is asked about (Add another bottle / View polish / Cancel; for the wishlist only View polish), and an owned close dupe of the entered color (shared dupe rule, computed on device) asks Add anyway / Wishlist instead / Cancel, while similar colors are only said with the result; then it says what the API answered (`savedMessage` in `src/lib/saved-message.ts`: a new polish, another bottle and how many there are now, the list a polish was moved from, that an owned one was not moved to the wishlist, or, for a scan, that an earlier try had saved it under the name typed then), with View polish, Add another polish and Done. The same add after a lost answer is sent with `retry`, so it adds no second bottle. Reached from Rapid Add's *Not in the catalog* ("Add manually", with the GTIN and typed hints) and Search's empty result ("Can't find it? Add it manually", with the query as the name) | `POST /polishes` (`retry` on a repeat; reads `saved`), `GET /reference/finishes`, `GET /polishes-held`, `GET /polishes?status=owned` |
| `/insights` | Insights (web: dashboard Collection stats, #271): spend by brand and by month, worn vs waiting + untried % (color polishes and toppers only, unlike the totals per status, which count every product), cost per wear lowest / highest, most worn top 10, plus a Wishlist panel (brand list prices per currency, unpriced counted); one currency chip per currency group (never summed or converted); bars are plain `View`s (`src/lib/insights.ts`); the month is chosen with arrows under the chart; header **Export** (CSV / JSON through the share sheet); one stats request (the wishlist panel uses its `wishlist`), refetched quietly on every focus (the spinner is for a pull). A failed request says so with Retry | `GET /stats/collection`, `GET /polishes/export` |
| `/looks` | Looks: vibe chips (occasion, mood, finish, Owned only, Include toppers), three looks from your owned polishes (`recommendLooks` from `swatchwatch-shared`, seeded; Shuffle changes the seed), steps marked Owned ✓ or Add with Add / ♡ behind the add guard, one main button for what is possible now (Wear this when every color is owned, else What to add (N), with a line on what is missing; `lookReadiness` in shared), Save and a Saved tab (where a look is from, when it was saved and worn; Rename in place; Delete asks first, and says when a share link ends with the look; its steps go by what is owned today), Wear this opens the mani sheet with the owned steps and roles and the mani keeps the look; `?with=<id>` builds every look around one polish; per-step Swap (owned alternatives, or "Nothing else you own fits here"), a Details sheet (application order, finish notes, owned and catalog substitutions), "What to add" (Buy from brand with the list price and as-of date, ♡ Wishlist behind the add guard, per-currency subtotals, Copy list) and Copy look (the web's share text, without the vibe/seed link) | `GET /polishes?status=owned`, `GET /polishes?category=&family=&nearHex=` (catalog gaps), `GET/POST/PATCH/DELETE /looks`, `GET /look-share` (before a delete), `GET /polishes/{id}` (the `with` polish, a saved look's list) and right before `PUT /polishes/{id}` (with `expected`), `POST /manicures` |
| `/gaps` | Collection gaps (Home → "Collection gaps"): one row per hue family, dark to light, in squares of at least 44 pt that name themselves to a screen reader ("Reds, dark: 3 polishes"). Each owned color polish counts once, by its display color; ones without a color are named below the map. A tapped square lists its polishes and the 6 nearest the catalog can add (Add / ♡ behind the add guard, "Search this color" → By color). "What to add next" names only squares the catalog can fill. Fewer than 5 owned colors: empty state with Browse the catalog / Import / Scan. The colors are saved per user, so the map opens offline | `GET /polishes?category=color&status=owned`, `GET /catalog/gap-squares`, `GET /polishes?gap=&availability=not-owned&nearHex=`; Add / ♡: `GET /polishes/{id}` right before `PUT /polishes/{id}` (with `expected`) |
| `/match` | Match a photo to your collection, wishlist or the catalog; Add / ♡ Wishlist on matches, Search opens a color of the photo in By color | `POST /polishes/match-image`, `GET /polishes/{id}` right before `PUT /polishes/{id}` (with `expected`) |
| `/profile` (tab) | Signed-in user (name, email), **Import from CSV** (opens `/import`), **Export collection** (CSV or JSON, every status or one, via the share sheet), then the web account menu's entries in its order (`components/account-menu.tsx`, `src/lib/account-menu.ts`): **Send feedback** (prefilled email with the screen and app version; only with `EXPO_PUBLIC_CONTACT_EMAIL`), **Privacy** and **Terms** (the web pages in the in-app browser; only with `EXPO_PUBLIC_WEB_URL`), **Delete account** (opens `/account`), **Sign out**; one "Version" line | `GET /polishes/export?format=&status=` |
| `/account` | Delete account (web: `/account` and its dialog, #539; `src/lib/account-deletion.ts`): what is deleted (the shared `deletedWithAccount`) → Continue → type `DELETE` → Delete my account. Admins see why they can't and Continue is off. On success the user is signed out, which clears the tokens, cached lists, shelf and private photos. A refusal shows the API's message and any other failure the web's wording, still signed in (except a 401, which ends the session as on every request); going back is blocked while the request runs | `DELETE /account` |
| `/import` | CSV import wizard (web: `/polishes/import`, #263): pick a `.csv`/`.tsv`/`.txt` with the document picker, map columns (auto-detected header, tap a column to change its field), review Matched / Needs review / Not in catalog / Can't import (candidate picker, add as private shade, skip, bulk actions), choose wishlist or used up for quantity-0 rows (D5), commit, summary (added / updated / skipped) | `POST /polish-imports`, `POST /polish-imports/{id}/commit` |

## Rapid Add (Add tab)

The screen leads with photographing the bottle (the label is the first photo type); a barcode in view is read by
itself.

- `expo-camera` scans EAN-13 / EAN-8 / UPC-A / UPC-E on device; codes are validated with the
  shared GS1 rules (`packages/shared/src/barcode/gtin.ts`). iOS reports UPC-A as a 0-prefixed
  EAN-13; the app sends the printed 12 digits because the capture API matches GTINs exactly.
- A scan starts a capture session with the GTIN (and any brand/shade hints), uploads a
  `barcode` frame as evidence and immediately asks `POST /api/capture/{id}/check`.
- The shutter adds `label` / `color` / `barcode` frames (≤ 6 per scan, JPEG ≤ 1600 px, EXIF
  dropped by re-encoding) to `POST /api/capture/{id}/frame`. Network errors, 408, 429 and 5xx
  retry automatically (1 s, 3 s); then the frame shows Retry / Remove. The API's per-user frame
  cap (#568: a 429 whose body `code` is `capture_rate_limited`) is the exception: it is not
  retried, and its own sentence ("… Try again in about 12 minutes.") is shown without
  "Tap Retry on it" (`shouldRetryUpload` / `uploadFailureMessage` in `src/lib/rapid-add.ts`).
  A scan that holds all the photos the API takes (#870: 409 `capture_session_full`) shows its own
  sentence the same way.
  With the server's `BOTTLE_CAPTURE_ENABLED` flag on, the API keeps frames as private blobs for up
  to 24 hours (released once the scan is resolved); they are never sent back to the app.
- **Check, don't add:** unlike the web (which finalizes and offers an undo), mobile uses the
  read-only `check` endpoint, so the verdict never changes the collection:
  - *You own this* (bottle count; "I bought another" adds one),
  - *On your wishlist* ("I bought it" moves it to owned),
  - *New to you — but close* (an owned close dupe from `/polishes/{id}/dupes`; Add anyway / Wishlist),
  - *New to you* (Add / Wishlist; "Similar to 3 you own" when there are similar colors),
  - *Which one is it?* (resolver candidates with ownership; pick one),
  - *Not in the catalog* (photograph the label / search by name / **Add manually**: opens
    `/polishes/new` with the GTIN, its format and any typed brand/shade hints; the barcode is
    sent with `POST /api/polishes` so the next scan of the bottle matches, for this user only).
  Adding uses `PUT /api/polishes/{shadeId}`; a barcode (SKU) match with no catalog shade is
  added through `POST /api/capture/{id}/finalize`. The verdict card's saves and **Add manually**
  send the scan's `captureId`, and "Scan next" calls `POST /api/capture/{id}/dismiss`, so the
  session records how it ended (#606; an add already recorded is kept).
- **Shelf mode** (`src/lib/shelf.ts`, `components/shelf-list.tsx`; web #426): every final verdict
  (own it / wishlist / near-dupe / new / not found; a pick waits for the choice) is appended to a
  shelf under the camera, newest first, with swatch, brand + shade, verdict chip and age. Entries
  keep the verdict they had when scanned and show what the shopper did afterwards (Added /
  Wishlisted / Bought another); the quick actions (Add, ♡ Wishlist, I bought another) use the
  same `PUT /api/polishes/{shadeId}` as the verdict card, never without a tap. "Scan next" keeps the
  list, a counts strip totals own / wishlist / new / not found, and a barcode scanned again is
  flagged in place ("Scanned already · 2 min ago") instead of appended. Up to 100 entries are
  saved per user through `api-cache` (ids, names, hexes, verdicts, GTINs and times only, never
  frames or private image URLs), restored on launch, and cleared by Clear shelf and on sign-out.
- **Bottle sequence** (server flag `BOTTLE_CAPTURE_ENABLED`, read as `bottleCapture` from
  `GET /api/config/flags`; off = the tab above, unchanged): a prompt card follows the server's
  `nextFrame` ("Show the front of the bottle", "Now the bottom", "Turn it so we see the color",
  with a hint, "Step n of m" and **Can't see it**, which calls `POST /api/capture/{id}/answer`
  with `skipSurface`). The shutter and "Choose a photo" take the asked-for surface (sent as
  `quality.surface`). The prompted surface's **outline** (the shared `DEFAULT_GUIDE_REGIONS`) is
  drawn over the preview, and a shutter photo of that surface sends it as `quality.guideRegion`,
  mapped through the preview's aspect-fill crop (`expo-camera` is `resizeAspectFill` on iOS and
  `FILL_CENTER` on Android while no `ratio` is set) by the shared `guideRegionInFrame`
  (`src/lib/guide-outline.ts`; library photos, live barcode reads and a landscape photo send none,
  and the server falls back to its default outline). The Barcode / Label / Color chips move under
  **More options** and apply to the next photo only, with no outline. A barcode read off the preview never checks at once here (#553, web
  parity): it is uploaded as a barcode frame and the server's `nextFrame` decides, so an unknown
  barcode goes on to the front / bottom / glass prompts while a catalog barcode match asks for
  nothing more and is matched by the auto-check. A shutter or library photo with the barcode in
  view is still the prompted surface's frame (the bottom's sticker is read; the GTIN rides along
  in `quality.gtin`). Both decisions are `shouldCheckLiveBarcode` / `nativeShotTarget` in
  `src/lib/rapid-add.ts`, on the shared `shouldCheckBarcodeFrame` / `stillFrameTarget`.
  When the server asks for nothing more and a photo is in, the check runs on its own (read-only,
  no `finalize`). **What we've read** under the camera (`components/bottle-read-panel.tsx`, rows
  from the shared `readPanelRows`) shows the barcode, brand, shade name, color and finish from
  the latest `readSoFar` of a frame, check or skip response, with what the last photo added
  marked New. There is no **auto-shutter** (the web fires the shutter once the bottle is held
  steady in the outline): `expo-camera` exposes no preview frames to measure, and polling
  `takePictureAsync` for samples would be slow, noisy and battery-hungry; it needs a frame
  processor (e.g. `react-native-vision-camera`), a new native dependency. The pure state is `bottleFlowReducer` / `deriveBottleCameraView` /
  `shouldAutoCheck` in `swatchwatch-shared`; the UI is `components/bottle-prompt.tsx`.
  - **Batch mode:** a brand field above the camera ("Going through one brand?") becomes
    "Going through: Loud Lacquer · **Done**". The brand is sent as the start hint of every scan
    (the server's canonical brand is remembered from its echo), skips the front photo, and is kept
    per user in the API cache (`src/lib/sticky-hints.ts`, so it survives a tab switch and a
    restart; Done and sign-out clear it).
  - **Create card:** a bottle the catalog can't match (or "None of these" on a pick) shows the
    server's suggestion as an editable card: brand (a brand only read off the bottle needs a
    "Yes, it's X" tap or an edit), shade name, color (hue chips or a typed hex) and finish. Add
    to collection / Wishlist call `POST /api/polishes` with the capture id and the scanned GTIN
    (`createPolishRequestFromCard`), then say what was saved: "Another bottle added, you now have 4"
    only when the API added one to a polish that was owned, and that an owned one was not moved
    when Wishlist was tapped. Nothing is created before that tap. When the typed brand and the brand read off the bottle disagree, the card
    and the pick list say so, with a **Switch to <brand>** button and a Typed / Bottle badge on
    each candidate. The *Not in the catalog* card shows the scan's photos above "Add manually".
  - Photos are only sent to match the bottle and are kept for up to 24 hours (the camera
    placeholder says so while the flag is on).
- No camera (simulator, denied permission, web preview): "Choose a photo" sends a library
  photo as a frame, and hints alone can be checked.

## Home, mani log and offline

- **Looks** (`/looks`, button on the Home panel; an optional Skin tone row of undertone and depth chips softly reorders bases and accents via `looks/skin-tone.ts` in shared, remembered per user through `api-cache` under `looks-skin-tone`) uses the web's recommender, which lives in `swatchwatch-shared` (`looks/recommend.ts`, so both apps recommend the same looks from the same seed). The screen fetches the owned list, runs `recommendLooks`, then asks for catalog shades and fills the gaps of the same looks with the shared `fillLooks`, as the web does, so nothing on screen is replaced. The requests are the shared `lookFillQueries()`, ranked by the API (toppers too), as on the web. A failed request is said with Retry and never shown as an empty collection, catalog or Saved tab. What comes of a tap (saved, copied, a failed ♡) is said on that look's card, or in the sheet while one is open. The guessed-color rule applies here too: a color guessed from a name is used only when no measured shade fits, and says "Estimated color". Save posts the same `SavedLookInput` snapshot the web saves, so saved looks appear on both; at 30 saved looks the server refuses a new one and the screen shows its message. Per-step Swap, the Details sheet, the shopping list and Copy look (`src/components/look-sheets.tsx`) use the same pure helpers as the web (`looks/detail.ts` in shared: `applicationOrder`, `finishNotes`, `shoppingItemsForLook`, `shoppingSubtotals` over `sumListPrices`, `shoppingListText`, `lookShareText`, `applyStepSwap`, `shopCandidatesForStep`); a swap lasts until Shuffle or a vibe change, also when catalog shades arrive later (`withSwap` / `applySwaps` in `src/lib/looks.ts`), a catalog shade in a sheet is only ever "to buy" (never swapped in as owned), brand links open only when `safeOutboundUrl` accepts them (http/https, no credentials), and the sheets' catalog rows never feed the recommender. Copy uses `expo-clipboard`. A saved look can be **renamed in place** (`components/look-name.tsx`, `PATCH /api/looks`, 60 characters, its key and share link stay). A name the account did not take waits on the device per user (`look-names` in the API cache, without its expiry, wiped on sign-out), is said on the card with Try again, and is sent again whenever the saved looks load (when the account refuses it then, the card says which name was not saved and why, until that is dismissed or the look is renamed, #1127); nothing is sent after a sign-out. The name is the owner's only: Copy look, Copy list and the saved snapshot carry the look's own title. A name answered after the screen was left shows on the one opened since. **What to add** of a saved look asks for the polishes the user does not own when it is opened. Not on mobile yet: Trending now, share links, opening a saved look, skin-tone preview, Color Search with a look's colors.

- **Rules shared with the web** (#1088) are in `packages/shared` (its README → "Rules both apps share"); many files in `src/lib` only re-export them. Write a rule the web needs too there from the start.
- **Collection gaps** (`/gaps`, `src/lib/gaps.ts`) uses the shared gap rules (`color/gaps.ts` and `color/gap-map.ts` in `swatchwatch-shared`: the same squares and the same "What to add next", `recommendFillableGapCells`, as the web page) and never downloads the catalog; Pick for me's thin-cell weighting reads the same binning.
- **Pick for me** uses the shared draw (`pick/pick-for-me.ts`, #1088: untried ×3, wear recency with a 2-day cooldown, thin hue × lightness cells ×2, never repeating the last three picks); the pick card logs today's mani in one tap with undo. **Pair it** uses the web's rule from `swatchwatch-shared` (`suggestPairings`, `color/pair-it.ts`): up to two owned pairings (complementary / analogous accent within `PAIR_MAX_DISTANCE`, or a topper) with swatches and a reason label; tap one to leave it out, and Log today's mani logs the pick (main) plus the selected pairings (accent / topper) as one manicure.
- **Log a mani** (`src/lib/mani.ts`, `components/log-mani-sheet.tsx`) builds the same `POST /api/manicures` body as the web form; roles cycle on tap. An optional photo (camera or library, re-encoded to JPEG ≤ 2048 px) is uploaded with `PUT /api/manicures/{id}/photo` right after the mani is created, the same order as the web form; if only the upload fails, the mani stays logged and the sheet stays open and says so, with the photo still there to try again, until the user goes on without it. Every way of closing the sheet (Cancel, swiping down, Android back) goes through one question when something would be lost (`closeManiQuestion`), with keeping it as the default, and does nothing while it saves; after a save without an answer the sheet says that the mani may already be in the log (#1013). Every way to log a mani sends a `clientRequestId` that stays the same across retries (`src/lib/log-mani.ts`, #990), so a second tap or a retry after a lost answer finds the first mani ("Already in today's log") instead of logging another; one-tap attempts are kept in memory only. **Wear this** sends the look with the mani (`look: { key, name }`), as long as one of the look's polishes is in it. **Deleting** a mani, in the log or with a one-tap Undo, reads it first (`src/lib/fresh-mani.ts`): one that was changed elsewhere is left alone, and when the answer is lost the app looks again before it says anything. Undo logs the same mani again, its look included, under an id of its own that the one-tap buttons and their Undo then mean; the Undo of a mani that is gone says "That mani was already removed". A one-tap button offers Undo only for a mani with nothing else in it. The Manis list shows each mani's photo as a private thumbnail. The polish detail shows worn count, last worn and tried/untried; after an undo the polish still counts as tried, which is said, and "Mark as untried" takes it back.
- **Insights** (Home panel button → `/insights`) shows the web dashboard's stats panels from `GET /api/stats/collection`, each with a skeleton, an empty state and an error banner with Retry; with several currencies a chip row picks the one every money panel shows. A collection with nothing bought shows one empty state. The screen refetches on every focus (the API drops its 60 s per-user cache on every polish and mani write), so changes made on other screens show when the user comes back.
- **Import from CSV** (Profile card → `/import`, `src/app/(app)/import.tsx`): `expo-document-picker` copies the file to the cache, `expo-file-system` reads it as text and the copy is deleted straight away; the shared parser and header detection (`packages/shared/src/import/`) run on the device for the mapping preview, then the raw CSV and the chosen mapping go to `POST /api/polish-imports` exactly like the web. Review decisions and the commit body come from the shared `import/import-review.ts` (`src/lib/polish-import.ts` re-exports it and adds what only the app needs). The review says above the list how many polishes the sheet leaves with fewer bottles and names the first five, and says on each row what happens to its count ("You have 3 bottles. This sets it to 1."), and says which second row of one polish is skipped (`importRowPlans`, shared with the web, #1126). The review list is a `FlatList`; a commit is a collection write like any other (below). Spreadsheet files (xlsx) are refused with a hint to save as CSV. The file contents are never logged.
- **Export collection** (Profile card and the Insights header, `src/lib/share-export.ts`): downloads `GET /api/polishes/export` with the bearer token, writes it to a `collection-export` folder in the app cache (`expo-file-system`) and opens the OS share sheet (`expo-sharing`). The folder is emptied before each export, right after the share sheet closes on iOS, and on sign-out; on Android the file stays until then because the receiving app may still be reading it. The web preview downloads the file instead. The contents are never logged.
- **Getting started and empty states** (#372 on the web, `src/components/getting-started.tsx`, `empty-state.tsx`, `src/lib/onboarding.ts`): while the user owns fewer than 5 polishes, and until 20 once started, the Home panel opens with a checklist card: Import a spreadsheet (`/import`), Scan a bottle (Add tab), Search the catalog (Search tab), a 20-swatch strip painted with the owned polishes' display hexes (oldest first), and Dismiss. The rules (goal 20, show below 5, started / dismissed / opened-step state) are the web's, moved to `swatchwatch-shared` (`onboarding.ts`); opened steps show a ✓ like the web. State is stored per user in AsyncStorage under the cache prefix (`swatchwatch.cache.v1:<userId>:getting-started`, no expiry) so sign-out wipes it. A brand-new user (nothing owned or wishlisted) sees only the card and one line instead of empty counts and buttons. Empty states with Browse the catalog / Import / Scan: Collection, Looks (no owned color polishes), Gaps and Insights; Manis points back to the Collection. No `onboarding.step_clicked` telemetry on mobile yet. `/import` is the CSV import wizard from the same batch.

- **Fresh lists after every write** (#991): each inventory or mani write in `src/api/client.ts` goes through `collectionWrite` (`src/lib/collection-writes.ts`). After a write that worked it drops the saved copies that no longer hold, then tells the mounted screens, which refetch at once when in front, else once when they come back (`useRefreshOnCollectionChange`). A refused request (4xx) changes nothing, except that 409 `polish_changed` brings the polish as it is, which goes to the screens like a change made elsewhere. When no answer came, the write may have been carried out or never sent, so the screens ask again but the saved copies stay: offline they are all there is. Screens never do this themselves; a new write function goes through it.
- **Rows with status buttons** (#1013): a row can be older than the collection, so every status or bottle count is written through `changePolish` (`src/lib/polish-write.ts`): it reads the polish, decides from what is there now, writes, and looks again when the answer is lost; changes of one polish run one after another. What it read goes along as `expected`: when the polish was changed in between, the API writes nothing and answers 409 `polish_changed` with the polish as it is. Every screen then shows that, and the change is decided again from it, at most three times (#1051). Rows use `changeStatus` / `useSetPolishStatus` on top of it (`src/lib/use-polish-status.ts`, `status-change.ts`), Rapid Add `shelfWrite`, and "Edit details". A row's change reads the polish again right before the write; when that is not what the row said, nothing is sent, the row shows what it is now, and a sentence says why. `useRowsOnCollectionChange` puts a polish changed on another screen into its row at once and asks for the rows again after a change that did not say which polish it was. Used by Search (text and color), a square of the gap map, Photo Match, Looks with its shopping list, and the polish screen. An answer that was asked for before a row changed does not take the change back (`useRowChanges`, `src/lib/row-changes.ts`). Rapid Add follows the same rule with `shelfWrite`, for the buttons of the verdict card and of the shelf: a polish that is owned, marked for destash or archived is never moved to the wishlist, and a bottle count goes on from what is there now.
- **Colors** (`src/theme/colors.ts`): button and chip colors in both themes; `colors.test.ts` checks that every text on its fill is at least 4.5:1. The brand pink carries dark ink, never white, and is no text color on a light fill.
- **Stale-while-revalidate** (`src/lib/api-cache.ts`): the first page of each Collection filter set (keyed by the canonical filter set, `polishFiltersKey`, so family / category / untried / sort views never share a cached page), the Home counts, the Insights stats and the first page of the mani log (without photo URLs) are saved in AsyncStorage per user (7-day expiry, wiped on sign-out; an answer that arrives after the sign-out is dropped, because it is saved through a `cacheWriter()` taken before the request was sent) and shown immediately while the fresh response loads. If the request fails the saved copy stays on screen with a banner. The signed-in user and token endpoint are stored with the session, so launching without a connection opens the saved data instead of the sign-in screen; the session is validated again as soon as a request reaches the API (a 401 or a rejected refresh token returns to sign-in; a 401 on a request sent without a token, such as a refetch right after sign-out, is ignored).

## Match to Collection

`/match` (from Search or Rapid Add) takes a camera or library photo, downsizes it to a 512 px
JPEG and calls `POST /api/polishes/match-image` (server-side palette extraction; the API never
stores the image) with the same request as the web page (#373: up to 8 colors, 8 matches each).
It matches like the web (shared `color/photo-palette.ts`, `src/lib/photo-match.ts`):

- **Scope** chips: My collection (default), Wishlist or Whole catalog; changing it re-runs the
  match on the photo already in memory.
- **Palette chips** choose which colors take part, on the device (no re-upload): background
  (light / shadow) and skin-tone colors are hidden by default unless the photo has nothing
  else, "Show all colors" brings them back, and tapping a chip drops or restores it.
- Matches are **grouped by photo color** (share of the photo, percent match and a Close match /
  Similar / Loose chip). Not-owned matches get **Add** (or "I bought it" on the wishlist) and
  **♡ Wishlist**, through the add guard (`src/lib/add-guard.ts`). Each match draws the photo's color against the
  polish's, and **Search** on a group opens that color in Search → By color; Back returns to the matches.
- A polish added or changed on another screen shows what it is now on the way back; after a change that did not
  say which polish it was, the photo is matched again with the old matches on screen until the answer is in.
- **Match another photo** clears the photo and results.
- An Add that fails is said on its own row and keeps the results and the palette; only a failed match offers to
  match again. No close match offers the whole catalog, colors are named in words, and the screen says that the
  photo is not stored. When camera access is off, the message has **Open Settings** (nail and mani photos too).

On-device extraction (native Accelerate / Palette modules, #105) is still open in #109.

## Nail photo

The polish detail shows "On my nails" (`components/nail-photo-section.tsx`, web:
`NailPhotoPanel`) only for a polish the caller owns that has an `inventoryItemId`, and never
in Collection rows. It loads with `GET /api/inventory/{inventoryItemId}/nail-photo`
(`{ photo: null }` = no photo yet; a 404 hides the card), takes a camera or library photo
through `prepareJpeg` (≤ 2048 px JPEG) and saves it with `PUT`, and deletes after a confirm
with `DELETE`. Loading, error and offline states use the shared `ErrorBanner` with Retry.

Private media rules (shared with mani photos, `src/lib/private-image*.ts`,
`components/private-image.tsx`):

- Photos come back as owner-scoped `v3` image URLs. They are fetched only with the caller's
  bearer token and only from the API origin; with no token the request is not sent.
- The bytes become an in-memory data URI (small LRU) shown by `expo-image` with
  `cachePolicy="none"`, so nothing is written to a disk cache; sign-out clears the memory.
- A photo that could not be loaded is a button that tries again (and asks for a fresh link).
- Taking or choosing a photo leaves files in the app's cache (`ImagePicker`, `Camera`, `ImageManipulator`).
  `prepareJpeg` deletes them once the photo is in memory, and sign-out empties the three folders
  (`src/lib/temp-photos.ts`). **Not yet checked on a device**; the choice of files is unit-tested, and never
  includes a photo in the user's library.
- Image bytes and capability URLs are never logged, and the offline mani-log copy in
  AsyncStorage drops photo URLs.

## Design tokens

`src/theme/theme.tsx` reads `LIGHT_THEME_COLORS` / `DARK_THEME_COLORS` / `BRAND_COLOR_TOKENS`
from `swatchwatch-shared`. That file is generated from the web theme
(`scripts/mobile-theme.css`, a pinned copy of the web theme from before its new look, `oklch()` → hex) by `npm run sync:design-tokens`; CI fails
when it drifts. Change colors in that file, then rerun the script.

## Monorepo notes

- The root `package.json` pins `react` / `react-dom` to `19.3.0` with `overrides` so the repo
  has one React: React Native's renderer must match React exactly, and the root `next`
  dependency would otherwise hoist a newer patch. Bump the override together with the web's and
  the Expo SDK's React versions.
- The shared package is consumed from `packages/shared/dist`; `npm run dev:mobile` builds it
  first, or run `npm run dev:shared` alongside to rebuild on change.
