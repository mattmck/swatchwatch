import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RuntimeSetting } from "swatchwatch-shared";
import { describeSettingSource, formatSettingValue, groupRuntimeSettings, parseIntegerInput } from "./runtime-settings-view";

function setting(overrides: Partial<RuntimeSetting> = {}): RuntimeSetting {
  return {
    key: "CAPTURE_FRAMES_PER_HOUR",
    label: "Capture frames per hour",
    description: "",
    group: "capture",
    type: "integer",
    min: 0,
    max: 100000,
    defaultValue: "300",
    deployedValue: null,
    overrideValue: null,
    effectiveValue: "300",
    quotedByPrivacyPolicy: false,
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  };
}

describe("groupRuntimeSettings", () => {
  it("orders the groups and leaves out an empty one", () => {
    const groups = groupRuntimeSettings([
      setting({ key: "B", group: "ingestion" }),
      setting({ key: "A", group: "features", type: "flag" }),
      setting({ key: "C", group: "ingestion" }),
    ]);
    assert.deepEqual(
      groups.map((entry) => [entry.group, entry.settings.map((s) => s.key)]),
      [
        ["features", ["A"]],
        ["ingestion", ["B", "C"]],
      ]
    );
  });
});

describe("formatSettingValue", () => {
  it("says on or off for a flag and groups the digits of a number", () => {
    assert.equal(formatSettingValue({ type: "flag" }, "true"), "on");
    assert.equal(formatSettingValue({ type: "flag" }, "false"), "off");
    assert.equal(formatSettingValue({ type: "integer" }, "100000"), "100,000");
  });
});

describe("describeSettingSource", () => {
  it("names the default when nothing is deployed", () => {
    assert.equal(describeSettingSource(setting()), "Deployed value: not set, so the default (300) applies.");
  });

  it("quotes the deployed value", () => {
    assert.equal(describeSettingSource(setting({ deployedValue: "500" })), 'Deployed value: "500".');
  });

  it("says who changed it here, and when", () => {
    assert.equal(
      describeSettingSource(setting({ deployedValue: "500", overrideValue: "50", updatedBy: "a@test.dev", updatedAt: "2026-12-28T10:00:00.000Z" })),
      'Changed here by a@test.dev on 2026-12-28. Deployed value: "500".'
    );
    assert.equal(
      describeSettingSource(setting({ type: "flag", defaultValue: "false", overrideValue: "true" })),
      "Changed here. Deployed value: not set, so the default (off) applies."
    );
  });
});

describe("parseIntegerInput", () => {
  it("accepts a whole number inside the range", () => {
    assert.deepEqual(parseIntegerInput(setting(), " 0050 "), { value: "50" });
    assert.deepEqual(parseIntegerInput(setting(), "0"), { value: "0" });
  });

  it("refuses a number between 0 (off) and the smallest that switches the setting on", () => {
    const people = setting({ min: 0, minWhenOn: 2, max: 1000 });
    assert.deepEqual(parseIntegerInput(people, "0"), { value: "0" });
    assert.deepEqual(parseIntegerInput(people, "2"), { value: "2" });
    for (const raw of ["1", "1001", "-1", "2.5", ""]) {
      assert.deepEqual(parseIntegerInput(people, raw), { error: "Enter 0 (off) or a whole number from 2 to 1,000." }, raw);
    }
  });

  it("refuses anything else with the range in words", () => {
    for (const raw of ["", "abc", "1.5", "-1", "100001", "1e3"]) {
      assert.deepEqual(parseIntegerInput(setting(), raw), { error: "Enter a whole number from 0 to 100,000." }, raw);
    }
  });
});
