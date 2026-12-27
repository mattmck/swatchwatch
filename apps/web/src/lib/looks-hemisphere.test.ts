import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HEMISPHERE_KEY, readHemisphere, writeHemisphere } from "./looks-hemisphere";

describe("the hemisphere of Trending now", () => {
  it("comes from the time zone until the user chooses, and the choice stays", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    assert.equal(readHemisphere(storage, "Australia/Sydney"), "south");
    assert.equal(readHemisphere(storage, "Europe/Oslo"), "north");
    writeHemisphere(storage, "north");
    assert.equal(readHemisphere(storage, "Australia/Sydney"), "north");
    kept.set(HEMISPHERE_KEY, "sideways");
    assert.equal(readHemisphere(storage, "Australia/Sydney"), "south");
  });

  it("works with storage blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    assert.equal(readHemisphere(blocked, "Pacific/Auckland"), "south");
    assert.doesNotThrow(() => writeHemisphere(blocked, "north"));
    assert.equal(readHemisphere(null, undefined), "north");
  });
});
