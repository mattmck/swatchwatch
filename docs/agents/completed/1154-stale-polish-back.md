- ✅ Save on the edit form no longer goes Back to a stale polish page (#1154, 2027-01-01; web)

`cameFromPolish` (`apps/web/src/lib/came-from.ts`) looked only at the address of the history entry before the form. When the polish's page and the form were two page loads, Back restored the page from the browser's back/forward cache as it was before the save, with no message. It now also asks that the entry is of the same document (`NavigationHistoryEntry.sameDocument`); otherwise the form puts a new polish page in its own place.

Left as it is: after such a save, the next Back leads to the older page from the first load.

Tests: `came-from.test.ts`, and `e2e/back-restored.spec.ts`, which failed before the change. A browser test only sees this with Chromium's back/forward cache on; Playwright switches it off.
