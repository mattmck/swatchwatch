import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createListSelections, LIST_SELECTIONS_KEY } from "./list-selections";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("what is ticked, per list", () => {
  it("each list has its own, and an empty one leaves nothing behind", () => {
    const storage = memory();
    const selections = createListSelections(() => storage, () => "ada");
    selections.write("owned|", ["3", "1"]);
    selections.write("owned|31", ["7"]);
    assert.deepEqual([selections.read("owned|"), selections.read("owned|31"), selections.read("destash|")], [["3", "1"], ["7"], []]);
    selections.write("owned|", []);
    assert.deepEqual([selections.read("owned|"), selections.read("owned|31")], [[], ["7"]]);
    selections.write("owned|31", []);
    assert.equal(storage.data.get(LIST_SELECTIONS_KEY), "null");
  });

  it("is nobody else's: another tab may have signed in as somebody else", () => {
    const storage = memory();
    let account: string | null = "ada";
    const selections = createListSelections(() => storage, () => account);
    selections.write("owned|", ["1"]);
    account = "bea";
    assert.deepEqual(selections.read("owned|"), []);
    selections.write("owned|31", ["9"]);
    account = "ada";
    assert.deepEqual(selections.read("owned|"), [], "and bea's first tick drops ada's");
  });

  it("does without storage, and with what it cannot read", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const selections = createListSelections(() => blocked, () => null);
    selections.write("owned|", ["1"]);
    assert.deepEqual(selections.read("owned|"), []);
    const storage = memory();
    for (const broken of ["{", "7", '{"account":null}', '{"account":null,"lists":{"owned|":"1"}}', '{"account":null,"lists":{"owned|":[1]}}']) {
      storage.data.set(LIST_SELECTIONS_KEY, broken);
      assert.deepEqual(createListSelections(() => storage, () => null).read("owned|"), [], broken);
    }
  });
});
