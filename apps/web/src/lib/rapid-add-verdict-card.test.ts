import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CaptureCheckResponse, PolishDupesResponse } from "swatchwatch-shared";
import { VerdictCard } from "../components/rapid-add/verdict-card";
import type { CaptureVerdict, CheckedVerdict } from "./capture-verdict";

interface CardButton {
  label: string;
  variant: string;
}

/** The card's footer buttons and links, in the order they are drawn. */
function footerButtons(verdict: CaptureVerdict, busy: "finalizing" | null = null): CardButton[] {
  const html = renderToStaticMarkup(
    createElement(VerdictCard, {
      verdict,
      busy,
      quantityRestored: false,
      undoing: false,
      onUndoQuantity: () => undefined,
      onScanNext: () => undefined,
    }),
  );
  const buttons: CardButton[] = [];
  const pattern = /<(button|a)\b[^>]*data-slot="button"[^>]*data-variant="([^"]+)"[^>]*>(.*?)<\/\1>/g;
  for (const match of html.matchAll(pattern)) {
    buttons.push({ variant: match[2], label: match[3].replace(/<[^>]+>/g, "").trim() });
  }
  return buttons;
}

function highlighted(buttons: CardButton[]): string[] {
  return buttons.filter((button) => button.variant === "brand").map((button) => button.label);
}

const notOwned: CheckedVerdict = {
  kind: "checked",
  relationship: "notOwned",
  display: "OPI — Big Apple Red",
  shadeId: "10",
  gtin: "",
};

function checked(overrides: Partial<CheckedVerdict>): CheckedVerdict {
  return { ...notOwned, ...overrides };
}

describe("VerdictCard buttons", () => {
  it("highlights Add to collection for a matched shade the user does not own", () => {
    const buttons = footerButtons(notOwned);
    assert.deepEqual(buttons, [
      { label: "Add to collection", variant: "brand" },
      { label: "Scan next", variant: "outline" },
      { label: "Add to wishlist", variant: "outline" },
      { label: "View polish", variant: "outline" },
    ]);
  });

  it("keeps Add first and highlighted while the add is running", () => {
    const buttons = footerButtons(notOwned, "finalizing");
    assert.deepEqual(buttons.slice(0, 2), [
      { label: "Adding…", variant: "brand" },
      { label: "Scan next", variant: "outline" },
    ]);
  });

  it("highlights Add for a barcode match without a shade too", () => {
    const buttons = footerButtons(checked({ shadeId: undefined }));
    assert.deepEqual(buttons, [
      { label: "Add to collection", variant: "brand" },
      { label: "Scan next", variant: "outline" },
    ]);
  });

  it("keeps Scan next highlighted when the shade is owned or on the wishlist", () => {
    const owned = footerButtons(checked({ relationship: "owned", quantity: 1 }));
    assert.deepEqual(owned.slice(0, 2), [
      { label: "Scan next", variant: "brand" },
      { label: "Add another bottle", variant: "outline" },
    ]);
    const wishlisted = footerButtons(checked({ relationship: "wishlisted" }));
    assert.deepEqual(wishlisted.slice(0, 2), [
      { label: "Scan next", variant: "brand" },
      { label: "I bought it", variant: "outline" },
    ]);
  });

  it("keeps Scan next highlighted once the bottle is saved", () => {
    assert.deepEqual(
      highlighted(footerButtons({ kind: "added", display: "OPI — Big Apple Red", shadeId: "10", priorOwnership: "none" })),
      ["Scan next"],
    );
    assert.deepEqual(
      highlighted(
        footerButtons({
          kind: "owned",
          display: "OPI — Big Apple Red",
          inventoryItemId: "7",
          shadeId: "10",
          previousQuantity: 1,
          quantity: 2,
        }),
      ),
      ["Scan next"],
    );
    assert.deepEqual(highlighted(footerButtons(checked({ relationship: "wishlisted", wishlistedNow: true }))), [
      "Scan next",
    ]);
  });

  it("leaves the other verdict kinds as they were", () => {
    assert.deepEqual(highlighted(footerButtons({ kind: "add", evidence: {} })), ["Scan next"]);
    assert.deepEqual(highlighted(footerButtons({ kind: "unknown_barcode", gtin: "0012345678905" })), ["Scan next"]);
    const pick = footerButtons({ kind: "pick", candidates: [], brandConflict: null, check: {} as CaptureCheckResponse });
    assert.deepEqual(pick, [
      { label: "Scan next", variant: "brand" },
      { label: "None of these", variant: "outline" },
    ]);
  });

  it("keeps the near-dupe warning's Cancel highlighted", () => {
    const dupes = { target: {}, dupes: [], dupeCount: 0 } as unknown as PolishDupesResponse;
    const buttons = footerButtons({
      kind: "near_dupe",
      display: "OPI — Big Apple Red",
      shadeId: "10",
      gtin: "",
      dupes,
      dupeKind: "dupe-owned",
    });
    assert.deepEqual(buttons, [
      { label: "Cancel", variant: "brand" },
      { label: "Add anyway", variant: "outline" },
      { label: "Wishlist instead", variant: "outline" },
      { label: "View polish", variant: "outline" },
    ]);
  });
});
