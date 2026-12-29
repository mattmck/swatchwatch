import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureCheckCandidate, CaptureCheckResponse } from "../types/capture";
import { bottleAnswer, candidateBrand, PICK_CANDIDATE_MAX, pickable } from "./bottle-answer";

const candidate = (id: string, over: Partial<CaptureCheckCandidate> = {}): CaptureCheckCandidate => ({
  entityType: "shade",
  entityId: id,
  shadeId: id,
  display: `Brand — Shade ${id}`,
  confidence: 0.6,
  ownership: { relationship: "notOwned" },
  ...over,
});
const check = (over: Partial<CaptureCheckResponse>): CaptureCheckResponse => ({ captureId: "c", status: "processing", outcome: "unmatched", confidence: 0, candidates: [], ...over });
const suggestedShade = { brandId: "2", brandName: "Essie", brandSource: "read" as const, shadeName: "Ballet Slippers", hex: "#F5D7DC", finish: "creme", gtin: null };
const asked = { outcome: "needs_question" as const, questionKey: "candidate_select" as const };
const fresh = { afterNoneOfThese: false };

describe("bottleAnswer", () => {
  it("a match is the answer, whatever else is there", () => {
    const match = candidate("7");
    assert.deepEqual(bottleAnswer(check({ outcome: "matched", match, suggestedShade }), fresh), { kind: "match", match });
  });

  it("the candidate question is a list to pick from, of those that can be added", () => {
    const many = [candidate("0", { shadeId: null }), ...Array.from({ length: 8 }, (_, i) => candidate(String(i + 1)))];
    const answer = bottleAnswer(check({ ...asked, candidates: many, suggestedShade }), fresh);
    assert.equal(answer.kind, "pick");
    assert.deepEqual(answer.kind === "pick" && answer.candidates.map((c) => c.entityId), ["1", "2", "3", "4", "5"]);
    assert.equal(pickable({ candidates: many }).length, PICK_CANDIDATE_MAX);
  });

  it("after None of these, the new shade that the bottle suggests", () => {
    const answer = bottleAnswer(check({ ...asked, candidates: [candidate("1")], suggestedShade }), { afterNoneOfThese: true });
    assert.equal(answer.kind === "create" && answer.card.brand, "Essie");
  });

  it("weak candidates of another question are not shown, and do not keep the new shade away", () => {
    const weak = { outcome: "needs_question", questionKey: "brand_shade", candidates: [candidate("1")] } as const;
    assert.equal(bottleAnswer(check({ ...weak, candidates: [...weak.candidates], suggestedShade }), fresh).kind, "create");
    assert.equal(bottleAnswer(check({ ...weak, candidates: [...weak.candidates] }), fresh).kind, "none");
  });

  it("nothing to go by is no answer", () => assert.deepEqual(bottleAnswer(check({}), fresh), { kind: "none" }));
});

describe("candidateBrand", () => {
  const conflict = {
    hinted: { brandId: "1", name: "OPI", source: "hint" as const },
    read: { brandId: "2", name: "Essie", source: "read" as const },
  };

  it("names the brand a candidate belongs to when the hint and the bottle disagree", () => {
    assert.deepEqual(candidateBrand({ brandId: "2" }, conflict), { source: "bottle", name: "Essie" });
    assert.deepEqual(candidateBrand({ brandId: "1" }, conflict), { source: "typed", name: "OPI" });
  });

  it("is null without a conflict, without a brand id or for another brand", () => {
    assert.equal(candidateBrand({ brandId: "2" }, null), null);
    assert.equal(candidateBrand({ brandId: undefined }, conflict), null);
    assert.equal(candidateBrand({ brandId: "9" }, conflict), null);
  });
});
