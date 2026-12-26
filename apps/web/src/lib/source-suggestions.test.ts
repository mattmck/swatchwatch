import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickSourceName, suggestSources, unknownSourceNames, type SourceOption } from "./source-suggestions";

const option = (name: string, displayName: string, kind: SourceOption["kind"] = "brand"): SourceOption => ({
  name,
  displayName,
  kind,
  enabled: true,
});
const SOURCES = [
  option("BeyondPolishShopify", "Beyond Polish", "retailer"),
  option("LeMiniMacaronShopify", "Le Mini Macaron"),
  option("OrlyShopify", "Orly"),
  option("PolishedForDaysShopify", "Polished for Days"),
];
const names = (options: SourceOption[]) => options.map((source) => source.name);

describe("suggestSources", () => {
  it("offers every source for an empty field", () => {
    assert.deepEqual(names(suggestSources(SOURCES, "")), names(SOURCES));
  });

  it("matches the store's name or its source name, names that start with the text first", () => {
    assert.deepEqual(names(suggestSources(SOURCES, "orly")), ["OrlyShopify"]);
    assert.deepEqual(names(suggestSources(SOURCES, "mini mac")), ["LeMiniMacaronShopify"]);
    assert.deepEqual(names(suggestSources(SOURCES, "polish")), ["PolishedForDaysShopify", "BeyondPolishShopify"]);
  });

  it("completes only the name being typed and leaves out names already picked", () => {
    assert.deepEqual(names(suggestSources(SOURCES, "OrlyShopify, polish")), ["PolishedForDaysShopify", "BeyondPolishShopify"]);
    assert.ok(!names(suggestSources(SOURCES, "OrlyShopify, ")).includes("OrlyShopify"));
  });
});

describe("pickSourceName", () => {
  it("replaces the name being typed and is ready for the next one", () => {
    assert.equal(pickSourceName("orl", "OrlyShopify", false), "OrlyShopify, ");
    assert.equal(pickSourceName("OrlyShopify, mini", "LeMiniMacaronShopify", false), "OrlyShopify, LeMiniMacaronShopify, ");
  });

  it("keeps one name for a job that takes exactly one", () => {
    assert.equal(pickSourceName("OrlyShopify, mini", "LeMiniMacaronShopify", true), "LeMiniMacaronShopify");
  });
});

describe("unknownSourceNames", () => {
  it("lists typed names that are no data source, and nothing before the list has loaded", () => {
    assert.deepEqual(unknownSourceNames(SOURCES, "OrlyShopify, Orly"), ["Orly"]);
    assert.deepEqual(unknownSourceNames(SOURCES, "OrlyShopify, "), []);
    assert.deepEqual(unknownSourceNames(null, "Orly"), []);
  });
});
