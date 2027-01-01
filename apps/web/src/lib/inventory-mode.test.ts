import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureCheckOutcome, CaptureCheckResponse, CaptureOwnershipRelationship, PolishDupe } from "swatchwatch-shared";
import { resolveNearDupeVerdict, verdictFromBottleCheck, verdictFromCheck, type CaptureVerdict, type CaptureVerdictKind } from "./capture-verdict";
import {
  HOLD_COPY,
  HOLD_REASONS,
  holdReasonForExisting,
  planInventoryMode,
  spokenName,
  type InventoryModePlan,
} from "./inventory-mode";
import { addedNotice, runEntry } from "./inventory-run";

const clear = { dupesChecked: true, brandConflict: false };
const add: InventoryModePlan = { action: "add", shadeId: "7" };
const hold = (reason: string) => ({ action: "hold", reason });

const match = (relationship: CaptureOwnershipRelationship, shadeId: string | null = "7") => ({
  entityType: "shade" as const,
  entityId: "7",
  shadeId,
  display: "OPI — Big Apple Red",
  confidence: 0.97,
  ownership: { relationship, ...(relationship === "owned" ? { quantity: 1 } : {}) },
});
const check = (over: Partial<CaptureCheckResponse>): CaptureCheckResponse => ({
  captureId: "c1",
  status: "processing",
  outcome: "unmatched",
  confidence: 0,
  candidates: [],
  ...over,
});
const suggestedShade = {
  brandId: null,
  brandName: "Tiny Brand",
  brandSource: "read" as const,
  shadeName: "Night",
  hex: null,
  finish: null,
  gtin: null,
};
const fromCheck = (response: CaptureCheckResponse) => verdictFromBottleCheck(response, { afterNoneOfThese: false, evidence: {} });

describe("planInventoryMode", () => {
  // Typed by the shared unions: a new outcome or relationship of the API fails type-checking here.
  const byRelationship: Record<CaptureOwnershipRelationship, InventoryModePlan | ReturnType<typeof hold>> = {
    notOwned: add,
    owned: hold("owned"),
    wishlisted: hold("wishlist"),
  };
  const byOutcome: Record<CaptureCheckOutcome, [string, CaptureCheckResponse, unknown][]> = {
    matched: (Object.keys(byRelationship) as CaptureOwnershipRelationship[]).map((relationship) => [
      `a match that is ${relationship}`,
      check({ outcome: "matched", match: match(relationship), candidates: [match(relationship)] }),
      byRelationship[relationship],
    ]),
    needs_question: [
      [
        "a pick list",
        check({ outcome: "needs_question", questionKey: "candidate_select", candidates: [match("notOwned")] }),
        hold("pick"),
      ],
      ["another question", check({ outcome: "needs_question", questionKey: "brand_shade" }), hold("unknown")],
      [
        "a question whose candidates have no shade",
        check({ outcome: "needs_question", questionKey: "candidate_select", candidates: [match("notOwned", null)] }),
        hold("unknown"),
      ],
    ],
    unmatched: [
      ["not in the catalog", check({ suggestedShade }), hold("create")],
      ["nothing read", check({}), hold("unknown")],
    ],
  };
  for (const [outcome, cases] of Object.entries(byOutcome)) {
    for (const [name, response, expected] of cases) {
      it(`${outcome}: ${name}`, () => assert.deepEqual(planInventoryMode(fromCheck(response), clear), expected));
    }
  }

  const byKind: Record<CaptureVerdictKind, [CaptureVerdict, unknown]> = {
    checked: [{ kind: "checked", relationship: "notOwned", display: "A", shadeId: "7", gtin: "111" }, add],
    near_dupe: [
      {
        kind: "near_dupe",
        display: "A",
        shadeId: "7",
        gtin: "",
        dupeKind: "near-dupe-owned",
        dupes: {
          target: { shadeId: "7", displayHex: null, displayHexSource: "none", finishes: [] },
          dupes: [],
          dupeCount: 1,
          highCount: 0,
          candidateCount: 1,
        },
      },
      hold("near_dupe"),
    ],
    pick: [{ kind: "pick", candidates: [], brandConflict: null, check: check({}) }, hold("pick")],
    create_card: [
      {
        kind: "create_card",
        brandConflict: null,
        card: {
          captureId: "c1",
          brand: "",
          brandSource: null,
          brandNeedsConfirm: false,
          shadeName: "",
          hex: null,
          finish: null,
          gtin: null,
        },
      },
      hold("create"),
    ],
    unknown_barcode: [{ kind: "unknown_barcode", gtin: "111" }, hold("unknown")],
    add: [{ kind: "add", evidence: {} }, hold("unknown")],
    owned: [{ kind: "owned", display: "A", inventoryItemId: "1", previousQuantity: 1, quantity: 2 }, hold("owned")],
    added: [{ kind: "added", display: "A", priorOwnership: "none" }, hold("owned")],
  };
  for (const [kind, [verdict, expected]] of Object.entries(byKind)) {
    it(`verdict ${kind}`, () => assert.deepEqual(planInventoryMode(verdict, clear), expected));
  }

  it("a barcode hit is added like a label match", () => {
    const verdict = verdictFromCheck(check({ outcome: "matched", match: match("notOwned") }), { gtin: "111" });
    assert.ok(verdict);
    assert.deepEqual(planInventoryMode(verdict, clear), add);
  });

  it("a new match is held when something about it is not certain", () => {
    const [verdict] = byKind.checked;
    assert.deepEqual(planInventoryMode(verdict, { ...clear, dupesChecked: false }), hold("dupe_unchecked"));
    assert.deepEqual(planInventoryMode(verdict, { ...clear, brandConflict: true }), hold("brand_conflict"));
    assert.deepEqual(planInventoryMode(verdict, { ...clear, undoneShades: ["7"] }), hold("undone"));
    assert.deepEqual(planInventoryMode(verdict, { ...clear, undoneShades: ["8"] }), add);
    // Without a shade there is nothing to compare or to wishlist, whatever the brands say.
    const bare = { ...verdict, shadeId: undefined } as CaptureVerdict;
    assert.deepEqual(planInventoryMode(bare, clear), hold("no_shade"));
    assert.deepEqual(planInventoryMode(bare, { ...clear, brandConflict: true }), hold("no_shade"));
  });

  it("owned and wishlisted stay that, whatever else is uncertain", () => {
    for (const [relationship, reason] of [["owned", "owned"], ["wishlisted", "wishlist"]] as const) {
      const verdict: CaptureVerdict = { kind: "checked", relationship, display: "A", shadeId: "7", gtin: "" };
      assert.deepEqual(planInventoryMode(verdict, { dupesChecked: false, brandConflict: true }), hold(reason));
    }
  });
});

describe("holdReasonForExisting", () => {
  it("names what the server found", () => {
    assert.equal(holdReasonForExisting("owned"), "owned");
    assert.equal(holdReasonForExisting("wishlist"), "wishlist");
    assert.equal(holdReasonForExisting("archived"), "had_before");
    assert.equal(holdReasonForExisting("destash"), "had_before");
    assert.equal(holdReasonForExisting(undefined), "save_failed");
  });
});

describe("copy", () => {
  it("has words for every reason, and says a name without its dash", () => {
    assert.deepEqual(Object.keys(HOLD_COPY).sort(), [...HOLD_REASONS].sort());
    assert.equal(spokenName("OPI — Big Apple Red"), "OPI Big Apple Red");
  });
});

describe("a match beside what the user owns (#1041)", () => {
  /** The whole way of a run: the check, the look at what they own, the plan, the shelf entry. */
  async function scan(grades: ("high" | "medium")[]) {
    const best = { shadeId: "3", brand: "Zoya", name: "Pixie", grade: grades[0] } as PolishDupe;
    const base = verdictFromBottleCheck(check({ outcome: "matched", match: match("notOwned") }), { afterNoneOfThese: false, evidence: {} });
    assert.ok(base);
    const { verdict, answered } = await resolveNearDupeVerdict(base, {
      suppressed: new Set(),
      loadDupes: async () => ({
        target: { shadeId: "7", displayHex: "#C4113C", displayHexSource: "vendor", finishes: [] },
        dupes: grades.length ? [best] : [],
        dupeCount: grades.length,
        highCount: grades.filter((grade) => grade === "high").length,
        candidateCount: 5,
      }),
    });
    const plan = planInventoryMode(verdict, { dupesChecked: answered, brandConflict: false });
    const entry = runEntry(verdict, { captureId: "c1", run: "r1", now: 1, reason: plan.action === "add" ? "save_failed" : plan.reason });
    return { plan, entry };
  }

  it("is added when it is only similar, and the line says how many", async () => {
    const { plan, entry } = await scan(["medium", "medium"]);
    assert.deepEqual(plan, add);
    assert.equal(entry.similarCount, 2);
    assert.equal(addedNotice(entry).text, "Added OPI Big Apple Red. Similar to 2 you own");
  });

  it("is added without a word when nothing is like it", async () => {
    const { plan, entry } = await scan([]);
    assert.deepEqual(plan, add);
    assert.equal(addedNotice(entry).text, "Added OPI Big Apple Red");
  });

  it("is held for a close dupe, also beside similar ones", async () => {
    const { plan, entry } = await scan(["high", "medium"]);
    assert.deepEqual(plan, hold("near_dupe"));
    assert.deepEqual([entry.dupe?.name, entry.similarCount], ["Zoya Pixie", undefined]);
  });
});
