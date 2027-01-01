- ✅ "You own this" by name follows the API's own rule (#1127, 2027-01-01; web, mobile, functions, shared; no migration)

- **The rule.** The apps compared brand and name themselves (`findOwnedSameShade`), without the brand's aliases, the finish check and "two matches are none". The Expo app could offer another bottle of a polish that the save did not add to, or miss one it did; both forms skipped the dupe check on the same guess. Now they ask `GET /api/polishes-held`, which runs the add's own lookup (`findHeldShadeByName`), and `findOwnedSameShade` is gone. An app that gets no answer within 2 seconds offers nothing; the save still says what it added.
- **Thermals.** The dupe check of a new polish passes on an owned thermal's other color, so that the dialog can draw it. It is still never compared (#1070).
- **Look names in the Expo app.** A waiting name that the account refuses when it is sent again was dropped without a word. The look's card now says which name was not saved and why, until it is dismissed or the look is renamed.

Tests: `inventory-writes.e2e.test.cjs` (alias, finish, two matches, another user), `access-control.unit.test.cjs`, `new-shade-dupes.test.ts`, mobile `add.test.tsx` and `looks.test.tsx`, web `polish-form.spec.ts`. Not tried on a phone.
