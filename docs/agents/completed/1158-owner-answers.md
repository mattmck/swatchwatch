# Three owner answers: places in the privacy text and in the deletion text, colors typed in review

- ✅ The owner's answers of 2026-12-29 to three open questions (#1158, `dev-future`). No migration, no change to stored data.

## Privacy page

"Your collection" says it now: "We also store the names of the places where you keep your polishes, and which polish is where." The approved words with "We also store" before them. The Expo app has no copy of the page: it opens the website's.

## Account deletion

The approved words, "the places you keep them in", were already in the shared list (`packages/shared/src/account-deletion.ts`, since #1152) for both apps, shown while `storagePlaces` is on for the user. Nothing had to change. Deleting an account removes the places and which polish is where: `USER_OWNED_DELETES` in `lib/account-deletion.ts`, with `ON DELETE CASCADE` behind it; `storage-places.e2e.test.cjs` holds it.

## A color typed in shade review counts as checked

| Approving with | Stored as | Says |
|---|---|---|
| Another vendor hex | `manual_label`, without a label, set by that admin | "checked by SwatchWatch" |
| No vendor hex, or the same color in any spelling | As it was | As it was: "picked by a user" for the submitter's color |
| An emptied vendor hex | No color, no source | The photo's color or the guess from the name |

- No store replaces such a color, also one that overwrites: `planIngestedVendorHex`, as for a promoted label.
- It is in the audit log, and Undo in Hex Labeling gives the replaced color back, as the user's when it was theirs.
- **Hex Labeling:** a label saved after the color was typed can still be promoted. The panel offered only Undo for a color without its label.
- The panel and the hint on the polish page say "set by an admin", no longer "from a manual label", which would be wrong for a typed color.

## Colors typed before this change

There is no reliable record of them, so there is no backfill. An approval stored who reviewed the shade and when, not which fields were changed; the telemetry event says only that something was edited. On `dev` and prod the approval did not touch the color's source at all, and the join's migration (`20261228030000000_shade-vendor-hex-user-source`) will call those colors picked by a user. An admin can set such a color again in Hex Labeling.
