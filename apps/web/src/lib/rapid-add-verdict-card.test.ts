import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CaptureCheckCandidate, CaptureCheckResponse, PolishDupesResponse } from "swatchwatch-shared";
import { Button } from "../components/ui/button";
import { VerdictCard, opensLinkElsewhere, type VerdictCardProps } from "../components/rapid-add/verdict-card";
import type { CaptureVerdict, CheckedVerdict } from "./capture-verdict";
import type { RapidAddBusy } from "./rapid-add-flow";

interface CardButton {
  label: string;
  variant: string;
}

function cardProps(verdict: CaptureVerdict, busy: RapidAddBusy | null): VerdictCardProps {
  return {
    verdict,
    busy,
    quantityRestored: false,
    undoing: false,
    onUndoQuantity: () => undefined,
    onScanNext: () => undefined,
  };
}

interface ElementProps {
  children?: ReactNode;
  variant?: string;
  disabled?: boolean;
}

/** Every element the card itself builds, in the order it draws them (nested components are not run). */
function elementsOf(node: ReactNode): { type: unknown; props: ElementProps }[] {
  const found: { type: unknown; props: ElementProps }[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<ElementProps>(child)) return;
    found.push({ type: child.type, props: child.props }, ...elementsOf(child.props.children));
  });
  return found;
}

/** The words in an element, read from its children (no markup involved). */
function textOf(node: ReactNode): string {
  const parts: string[] = [];
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") parts.push(String(child));
    else if (isValidElement<ElementProps>(child)) parts.push(textOf(child.props.children));
  });
  return parts.join("").trim();
}

/** The card's element tree: `VerdictCard` uses no hooks, so it can be called like a function. */
function cardTree(verdict: CaptureVerdict, busy: RapidAddBusy | null = null): ReactNode {
  return VerdictCard(cardProps(verdict, busy));
}

/** The card's footer buttons and links, in the order they are drawn. */
function footerButtons(verdict: CaptureVerdict, busy: RapidAddBusy | null = null): CardButton[] {
  return elementsOf(cardTree(verdict, busy))
    .filter((element) => element.type === Button)
    .map((element) => ({ label: textOf(element.props.children), variant: element.props.variant ?? "default" }));
}

/** The candidate rows of a pick list (plain `<button>` elements) and whether each can be tapped. */
function pickRows(verdict: CaptureVerdict, busy: RapidAddBusy | null): { disabled: boolean }[] {
  return elementsOf(cardTree(verdict, busy))
    .filter((element) => element.type === "button")
    .map((element) => ({ disabled: element.props.disabled === true }));
}

function highlighted(buttons: CardButton[]): string[] {
  return buttons.filter((button) => button.variant === "default").map((button) => button.label);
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
      { label: "Add to collection", variant: "default" },
      { label: "Scan next", variant: "outline" },
      { label: "Add to wishlist", variant: "outline" },
      { label: "View polish", variant: "outline" },
    ]);
  });

  it("draws Add before Scan next in the rendered page", () => {
    const html = renderToStaticMarkup(createElement(VerdictCard, cardProps(notOwned, null)));
    const add = html.indexOf("Add to collection");
    const scanNext = html.indexOf("Scan next");
    assert.ok(add > 0 && scanNext > add, "Add to collection comes first");
    assert.ok(html.indexOf('data-variant="default"') < add, "the first highlighted button is Add");
    assert.equal(html.split('data-variant="default"').length - 1, 1, "one highlighted button");
  });

  it("keeps Add first and highlighted while the add is running", () => {
    const buttons = footerButtons(notOwned, "finalizing");
    assert.deepEqual(buttons.slice(0, 2), [
      { label: "Adding…", variant: "default" },
      { label: "Scan next", variant: "outline" },
    ]);
  });

  it("highlights Add for a barcode match without a shade too", () => {
    const buttons = footerButtons(checked({ shadeId: undefined }));
    assert.deepEqual(buttons, [
      { label: "Add to collection", variant: "default" },
      { label: "Scan next", variant: "outline" },
    ]);
  });

  it("puts the add first on every card; on an owned one Scan next stays the highlighted step", () => {
    const owned = footerButtons(checked({ relationship: "owned", quantity: 1 }));
    assert.deepEqual(owned.slice(0, 2), [
      { label: "Add another bottle", variant: "outline" },
      { label: "Scan next", variant: "default" },
    ]);
    const wishlisted = footerButtons(checked({ relationship: "wishlisted" }));
    assert.deepEqual(wishlisted.slice(0, 2), [
      { label: "I bought it", variant: "default" },
      { label: "Scan next", variant: "outline" },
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
      "I bought it",
    ]);
  });

  it("highlights the way on when the bottle was not found, was asked about or has an unknown barcode", () => {
    assert.deepEqual(footerButtons({ kind: "add", evidence: {} }), [
      { label: "Add manually", variant: "default" },
      { label: "Scan next", variant: "outline" },
    ]);
    assert.deepEqual(highlighted(footerButtons({ kind: "unknown_barcode", gtin: "0012345678905" })), ["Scan next"]);
    const pick = footerButtons({ kind: "pick", candidates: [], brandConflict: null, check: {} as CaptureCheckResponse });
    // The pick list asks for a tap on a shade, so the button that drops the scan is not highlighted (#674).
    assert.deepEqual(pick, [{ label: "Scan next", variant: "outline" }]);
  });

  it("takes one answer to a pick list: rows and None of these are off while it is checked", () => {
    const candidate = (id: string) =>
      ({
        entityType: "shade",
        entityId: id,
        shadeId: id,
        display: `Shade ${id}`,
        ownership: { relationship: "notOwned" },
      }) as unknown as CaptureCheckCandidate;
    const pick: CaptureVerdict = {
      kind: "pick",
      candidates: [candidate("10"), candidate("11")],
      brandConflict: null,
      check: {} as CaptureCheckResponse,
    };
    // The two shades, and "None of these, add it as new" as the last row.
    assert.deepEqual(pickRows(pick, null), [{ disabled: false }, { disabled: false }, { disabled: false }]);
    assert.deepEqual(pickRows(pick, "checking"), [{ disabled: true }, { disabled: true }, { disabled: true }]);

    const waiting = renderToStaticMarkup(createElement(VerdictCard, cardProps(pick, "checking")));
    assert.ok(waiting.includes("Checking…"), "says the answer is being checked");
    assert.equal(waiting.split("disabled=").length - 1, 3, "two rows and None of these are disabled");
    const idle = renderToStaticMarkup(createElement(VerdictCard, cardProps(pick, null)));
    assert.ok(!idle.includes("Checking…") && !idle.includes("disabled="));
  });

  it("puts Add anyway where Add to collection is on any other new shade", () => {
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
      { label: "Add anyway", variant: "default" },
      { label: "Cancel", variant: "outline" },
      { label: "Wishlist instead", variant: "outline" },
      { label: "View polish", variant: "outline" },
    ]);
  });
});

describe("near-dupe links", () => {
  const plain = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

  it("treats a plain click as leaving the card", () => {
    assert.equal(opensLinkElsewhere(plain), false);
  });

  it("keeps the card for a click that opens the dupe in a new tab or window", () => {
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      assert.equal(opensLinkElsewhere({ ...plain, [key]: true }), true, key);
    }
  });
});
