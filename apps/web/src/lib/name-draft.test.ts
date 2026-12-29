import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearNameDraft, readNameDraft, readWantsEmailDraft, writeNameDraft, writeWantsEmailDraft } from "./name-draft";

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  } as Storage;
}

describe("the name being typed on the first-run screen", () => {
  it("survives a reload, for the same account only", () => {
    const storage = memoryStorage();
    writeNameDraft(storage, "account-a", "Ada Love");
    assert.equal(readNameDraft(storage, "account-a"), "Ada Love");
    assert.equal(readNameDraft(storage, "account-b"), "");
  });

  it("is gone once cleared, or once the field is emptied", () => {
    const storage = memoryStorage();
    writeNameDraft(storage, "account-a", "Ada");
    clearNameDraft(storage);
    assert.equal(readNameDraft(storage, "account-a"), "");
    writeNameDraft(storage, "account-a", "Ada");
    writeNameDraft(storage, "account-a", "");
    assert.equal(readNameDraft(storage, "account-a"), "");
  });

  it("keeps an unticked box about email with it, cleared together", () => {
    const storage = memoryStorage();
    assert.equal(readWantsEmailDraft(storage, "account-a"), true);
    writeWantsEmailDraft(storage, "account-a", false);
    writeNameDraft(storage, "account-a", "Ada");
    writeNameDraft(storage, "account-a", "");
    assert.equal(readWantsEmailDraft(storage, "account-a"), false);
    assert.equal(readWantsEmailDraft(storage, "account-b"), true);
    writeNameDraft(storage, "account-a", "Ada");
    writeWantsEmailDraft(storage, "account-a", true);
    assert.equal(readWantsEmailDraft(storage, "account-a"), true);
    assert.equal(readNameDraft(storage, "account-a"), "Ada");
    writeWantsEmailDraft(storage, "account-a", false);
    clearNameDraft(storage);
    assert.equal(readWantsEmailDraft(storage, "account-a"), true);
    assert.equal(readWantsEmailDraft(null, "account-a"), true);
  });

  it("does nothing when storage is blocked or holds something else", () => {
    const blocked = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    } as unknown as Storage;
    writeNameDraft(blocked, "a", "Ada");
    clearNameDraft(blocked);
    assert.equal(readNameDraft(blocked, "a"), "");
    assert.equal(readNameDraft(null, "a"), "");
    const odd = memoryStorage();
    odd.setItem("swatchwatch:name-draft", "{\"accountId\":\"a\",\"name\":5}");
    assert.equal(readNameDraft(odd, "a"), "");
  });
});
