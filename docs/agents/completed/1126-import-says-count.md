- ✅ The Expo app's CSV import says what it does to a bottle count (#1126, 2027-01-01; mobile, shared)

The import sets the count its row names, it does not add to it. The web's review said so (#1041), the app's did not. Now the app's review has a note above the list, "1 polish will have fewer bottles than now." with the numbers before and after, and each row says "You have 3 bottles. This sets it to 1." or that it is a second row of one polish and is skipped. Skipping the row takes it out of the note. The Import button counts polishes, without such second rows, as on the web.

What the two reviews share moved to `packages/shared/src/import/import-review.ts` (`loweredCounts`, `loweredCountsText`, `LOWERED_SHOWN`, `polishesToImport`); the web page uses it too and looks the same.

Whether an import may lower a count without asking is still the owner's open question (`1041-dupes-add-import-pass4.md`). Tests: `apps/mobile/tests/import.test.tsx`, `import-review.test.ts`. Not tried on a phone.
