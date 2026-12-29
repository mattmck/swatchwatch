- ✅ Looks from a pile (#1130, 2026-12-29, `dev-future`; feature `looks`, no migration, no server change)

Somebody who pulls a handful of bottles out of her bins gets looks from only those. The design, and where this differs from it, is `docs/designs/bins-and-storage.md`; the color rules are in `docs/agents/color.md`, the page in `docs/agents/web-routes.md`, the shared code in `packages/shared/src/looks/pile.ts`.

- **Select** on My Collection has "Start a pile" beside "Move to…", for 2 to 12 ticked polishes; below and above that the bar says why not. It is there with `looks` alone too, and then only on My Collection.
- **Looks with `?pile=<ids>`** uses only those, asks the catalog for nothing, and shows them in a strip: take one out, "Clear pile", "Change pile" (My Collection with these ticked), "Just pick one", "Add ideas from the rest of my collection". Each change is a step in the history.
- **What is left out is said:** polishes that are not owned, more than 12, and each bottle that is in no look, by why (nothing fitted, a topper, no color, no nail color).
- **A small pile** for which no look puts two bottles together shows the two that contrast best, with "Wear these".

## Decided while building

- **The pair answers "what goes with what",** so it also comes when the only looks are of one color. The limits of a look did not change.
- **The rest of the collection fills in, the pile leads:** every look is made around a bottle of the pile (only her own swap can take it out), and a step takes one of those before a better match from elsewhere (`recommendLooks({ pile })`). It never brings in the catalog.
- **A pile is hers:** a copied look link leaves it out, and it is not stored anywhere but in the address.
- **A pile of one** is no pile: the page says so and offers looks with that polish.

## Fixed on the way

- **Forward after Back to a list with ticks** (#1117) showed the right page under the list's address, so a pile was lost. `lib/back-step.ts` took it for a Back that closes the select mode, and wrote the list's address over the other page's.

**Not checked:** a real phone, Safari, a screen reader, a real pile of real bottles. No Expo screen: the rules are ready for one.

**Tests:** `packages/shared/src/looks/pile.test.ts`, `pick/pick-for-me.test.ts`; `apps/web/src/lib/looks-url.test.ts`, `polish-list-url.test.ts`, `back-step.test.ts`; `apps/web/e2e/looks-pile.spec.ts`.
