import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ManicurePolish } from "../types/manicure";
import type { Polish } from "../types/polish";
import {
  buildManicureRequest,
  defaultRoleFor,
  entryFromManicurePolish,
  entryFromPolish,
  isManiFormChanged,
  maniFormProblem,
  oncePerRole,
  quickLogRequest,
  type ManiEntry,
} from "./entries";

const entry = (shadeId: string, role: ManiEntry["role"] = "color"): ManiEntry => ({ shadeId, role, brand: "B", name: `S${shadeId}` });

describe("entries", () => {
  it("toppers default to the topper role, everything else to color", () => {
    assert.equal(defaultRoleFor({ finishes: ["glitter", "topper"] }), "topper");
    assert.equal(defaultRoleFor({ finish: "creme" }), "color");
    // Product category wins (#349): coats go under/over, a topper is a topper even without the finish.
    assert.equal(defaultRoleFor({ finishes: ["glitter"], productCategory: "topper" }), "topper");
    assert.equal(defaultRoleFor({ productCategory: "base_coat" }), "base");
    assert.equal(defaultRoleFor({ productCategory: "treatment" }), "base");
    assert.equal(defaultRoleFor({ productCategory: "top_coat" }), "topper");
    assert.equal(defaultRoleFor({ productCategory: "accessory" }), "other");
    assert.equal(defaultRoleFor({ finishes: ["creme"], productCategory: "color" }), "color");
    assert.deepEqual(quickLogRequest({ id: "9", finishes: ["topper"] }, "2026-10-17"), {
      wornOn: "2026-10-17",
      polishes: [{ shadeId: "9", role: "topper" }],
    });
  });

  it("quickLogRequest adds companions in order, dropping duplicate shade/role pairs", () => {
    assert.deepEqual(
      quickLogRequest({ id: "1", finish: "creme" }, "2026-10-17", [
        { id: "2", role: "accent" },
        { id: "3", role: "topper" },
        { id: "2", role: "accent" },
        { id: "1", role: "color" },
      ]),
      {
        wornOn: "2026-10-17",
        polishes: [
          { shadeId: "1", role: "color" },
          { shadeId: "2", role: "accent" },
          { shadeId: "3", role: "topper" },
        ],
      }
    );
  });

  it("keep the first of a polish in a role, in order", () => {
    const entries = [entry("1"), entry("2", "accent"), { ...entry("2", "accent"), name: "again" }, entry("2", "topper")];
    assert.deepEqual(oncePerRole(entries).map((e) => `${e.name} ${e.role}`), ["S1 color", "S2 accent", "S2 topper"]);
  });

  it("have the color to draw, and a thermal's other one", () => {
    const extraColors = [{ role: "warm", hex: "#F4C2C2" }] as Polish["extraColors"];
    const thermal = { id: "9", brand: "B", name: "N", vendorHex: "#5B2245", finishes: ["thermal"], extraColors } as Polish;
    assert.deepEqual(entryFromPolish(thermal), { shadeId: "9", role: "color", brand: "B", name: "N", hex: "#5B2245", extraColors });
    const worn = { shadeId: "9", role: "accent", brand: "B", name: "N", vendorHex: "", nameHex: "#112233" } as unknown as ManicurePolish;
    assert.deepEqual(entryFromManicurePolish(worn), { shadeId: "9", role: "accent", brand: "B", name: "N", hex: "#112233" });
  });
});

describe("the mani form", () => {
  const ok = { wornOn: "2026-10-17", entries: [entry("1")], notes: "" };
  const kind = (over: Partial<typeof ok>) => maniFormProblem({ ...ok, ...over }, "2026-10-17")?.kind ?? null;

  it("finds what the API would refuse, the first thing first", () => {
    assert.equal(kind({}), null);
    for (const wornOn of ["", "10/17/2026", "2026-02-30"]) assert.equal(kind({ wornOn, entries: [] }), "no-date", wornOn);
    assert.equal(kind({ wornOn: "2026-10-18" }), "future", "tomorrow");
    assert.equal(kind({ entries: [] }), "no-polishes");
    assert.equal(kind({ entries: Array.from({ length: 21 }, (_, i) => entry(String(i))) }), "too-many");
    assert.deepEqual(maniFormProblem({ ...ok, entries: [entry("1"), entry("2"), entry("2")] }, "2026-10-17"), { kind: "twice", entry: entry("2") });
    assert.equal(kind({ entries: [entry("1"), entry("1", "accent")] }), null);
    assert.equal(kind({ notes: "x".repeat(2001) }), "long-notes");
    assert.equal(kind({ notes: `  ${"x".repeat(2000)}  ` }), null, "spaces around the notes are not saved");
  });

  it("builds the API request in pick order, blank notes as null", () => {
    assert.deepEqual(
      buildManicureRequest({ wornOn: "2026-10-17", entries: [entry("2", "base"), entry("1")], notes: "  " }),
      {
        wornOn: "2026-10-17",
        notes: null,
        polishes: [
          { shadeId: "2", role: "base" },
          { shadeId: "1", role: "color" },
        ],
      }
    );
    assert.equal(buildManicureRequest({ wornOn: "2026-10-17", entries: [entry("1")], notes: " glossy " }).notes, "glossy");
  });

  it("has changed when its day, notes or polishes have, not by spaces", () => {
    assert.equal(isManiFormChanged({ ...ok, notes: "  " }, ok), false);
    for (const over of [{ wornOn: "2026-10-16" }, { notes: "chip" }, { entries: [] }, { entries: [entry("1", "accent")] }]) {
      assert.equal(isManiFormChanged({ ...ok, ...over }, ok), true, JSON.stringify(over));
    }
  });
});
