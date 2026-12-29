import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allUserFeatures, USER_FEATURE_NAMES, type UserFeatureName } from "swatchwatch-shared";
import {
  ENTRY_POINTS,
  homeNewUserText,
  insightsButtonTitle,
  insightsEmptyText,
  manualFormAlwaysOpen,
  visibleEntryPoints,
  type EntryPoint,
} from "./entry-points";

const ON = allUserFeatures(true);

/** What disappears when only this feature is off. Change it together with the app. */
const HIDDEN_BY: Partial<Record<UserFeatureName, EntryPoint[]>> = {
  looks: ["homeLooks", "polishLooks"],
  photoMatch: ["searchPhotoMatch", "addPhotoMatch"],
  gapMap: ["homeGaps"],
  maniLog: [
    "manisTab",
    "homeLogMani",
    "homeUntried",
    "triedState",
    "polishWear",
    "polishNailPhoto",
    "looksWear",
    "insightsWear",
  ],
  stats: ["homeUntried", "homeInsights", "manisCostPerWear"],
  manualAdd: ["searchManualAdd"],
  storagePlaces: ["storagePlaces"],
};

describe("visibleEntryPoints", () => {
  it("shows everything while every feature is on", () => {
    assert.ok(Object.values(visibleEntryPoints(ON)).every(Boolean));
  });

  it("shows nothing while every feature is off", () => {
    assert.ok(Object.values(visibleEntryPoints(allUserFeatures(false))).every((shown) => !shown));
  });

  for (const name of USER_FEATURE_NAMES) {
    it(`${name} off hides exactly its own entry points`, () => {
      const shown = visibleEntryPoints({ ...ON, [name]: false });
      const hidden = ENTRY_POINTS.filter((entry) => !shown[entry]);
      assert.deepEqual(hidden.sort(), [...(HIDDEN_BY[name] ?? [])].sort());
    });
  }
});

describe("texts that name features", () => {
  it("leave out the ones that are off", () => {
    assert.match(insightsButtonTitle({ maniLog: true }), /worn/);
    assert.doesNotMatch(insightsButtonTitle({ maniLog: false }), /wor?n|wear/);
    assert.match(homeNewUserText({ stats: true }), /insights/);
    assert.equal(homeNewUserText({ stats: false }), "Your counts and picks show up here as soon as you add a polish.");
    assert.doesNotMatch(insightsEmptyText({ maniLog: false }), /wear/);
  });
});

describe("manualFormAlwaysOpen", () => {
  it("is open for a scan and what it read, and gated as a plain form", () => {
    assert.equal(manualFormAlwaysOpen({}), false);
    assert.equal(manualFormAlwaysOpen({ barcode: undefined, name: "" }), false);
    for (const key of ["capture", "barcode", "brand", "name"]) assert.equal(manualFormAlwaysOpen({ [key]: "x" }), true, key);
  });
});
