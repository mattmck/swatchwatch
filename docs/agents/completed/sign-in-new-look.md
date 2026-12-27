# Sign-in and account screens in the new look

- Sign-in card, sign-in errors, name screen and account messages use `heading-page` and the `default` button, so the main action is the brand's purple in light and lilac in dark.
- `AuthLoading` shows the painted nail tips (`BrandSpinner`). The "Signing you in…" cover in the page's HTML has the same type and stands where the loading words come next.
- An address that does not exist gets the landing page from the host and now keeps it, instead of being drawn again with a loading message in between. `isPublicPath()` lists the pages of the app (`APP_PATHS`), and a test compares that list with `src/app`; every page keeps its own `RequireAuth`.
