import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "swatchwatch-shared";
import type { Look } from "./looks";
import { DEFAULT_VIBE } from "./looks";
import {
  MAX_SAVED_LOOKS,
  addSavedLook,
  looksToShow,
  looksToUpload,
  mergeSavedLooks,
  namesToSend,
  pendingAfter,
  parseSavedLooks,
  removeSavedLook,
  renamePending,
  replaceSavedLook,
  saveFailure,
  suggestedReplacement,
  toSavedLook,
} from "./looks-saved";

const polish = { id: "12", brand: "Brand", name: "Nude", vendorHex: "#E8D5C4", status: "owned" } as Polish;

const look: Look = {
  templateId: "office-neutral",
  name: "Office Neutral",
  description: "",
  difficulty: "easy",
  minutes: 15,
  ownedSteps: 1,
  missingSteps: 1,
  steps: [
    { role: "base", label: "Base", targetHex: "#D8BFAA", hex: "#E8D5C4", polish, source: "owned", distance: 0.05, alternatives: [] },
    { role: "accent", label: "Accent nail", targetHex: "#A8846A", hex: "#A8846A", polish: null, source: "template", distance: null, alternatives: [] },
  ],
};

describe("toSavedLook", () => {
  it("keeps only what is needed to show and re-wear the look", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date("2026-10-18T10:00:00Z"));
    assert.equal(saved.id, "office-neutral:12,-");
    assert.equal(saved.savedAt, "2026-10-18T10:00:00.000Z");
    assert.deepEqual(saved.steps, [
      { role: "base", label: "Base", hex: "#E8D5C4", source: "owned", shadeId: "12", brand: "Brand", name: "Nude" },
      { role: "accent", label: "Accent nail", hex: "#A8846A", source: "template" },
    ]);
  });
});

describe("saved look list", () => {
  it("adds newest first and dedupes by id", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date(0));
    const list = addSavedLook(addSavedLook([{ ...saved, id: "x" }], saved), saved);
    assert.deepEqual(list.map((l) => l.id), [saved.id, "x"]);
    assert.deepEqual(removeSavedLook(list, saved.id).map((l) => l.id), ["x"]);
  });

  it("never drops a look by itself, however many there are (#724, #992)", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date(0));
    const server = Array.from({ length: MAX_SAVED_LOOKS + 15 }, (_, i) => ({
      ...saved,
      id: `x${i}`,
      savedAt: new Date(1000 * (100 - i)).toISOString(),
    }));
    const waiting = { ...saved, id: "waiting", savedAt: new Date(200_000).toISOString() };
    assert.equal(addSavedLook(server, waiting).length, server.length + 1);
    assert.deepEqual(mergeSavedLooks(server, [waiting]).map((l) => l.id), ["waiting", ...server.map((l) => l.id)]);
    const stored = Array.from({ length: MAX_SAVED_LOOKS + 15 }, () => saved);
    assert.equal(parseSavedLooks(JSON.stringify(stored)).length, stored.length, "the copy on this device too");
  });

  it("renames a look in its place, and keeps when it was worn in the copy on this device", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date(0));
    const list = replaceSavedLook([{ ...saved, id: "x" }, saved], { ...saved, name: "Court date" });
    assert.deepEqual(list.map((l) => l.name), ["Office Neutral", "Court date"]);
    const worn = { count: 2, lastOn: "2026-12-24" };
    assert.deepEqual(parseSavedLooks(JSON.stringify([{ ...saved, worn }]))[0].worn, worn);
    for (const bad of [null, { count: 0, lastOn: "2026-12-24" }, { count: 1, lastOn: "today" }, 3]) {
      assert.deepEqual(parseSavedLooks(JSON.stringify([{ ...saved, worn: bad }])), [saved]);
    }
  });

  it("parses stored JSON defensively", () => {
    const saved = toSavedLook(look, DEFAULT_VIBE, new Date(0));
    assert.deepEqual(parseSavedLooks(JSON.stringify([saved])), [saved]);
    assert.deepEqual(parseSavedLooks(null), []);
    assert.deepEqual(parseSavedLooks("not json"), []);
    assert.deepEqual(parseSavedLooks(JSON.stringify({ a: 1 })), []);
    assert.deepEqual(parseSavedLooks(JSON.stringify([{ id: 3 }, saved])), [saved]);
  });
});

describe("server sync helpers", () => {
  const a = { ...toSavedLook(look, DEFAULT_VIBE, new Date("2026-10-01T00:00:00Z")) };
  const b = { ...a, id: "french-modern:-,-", templateId: "french-modern", savedAt: "2026-10-02T00:00:00.000Z" };

  it("keeps a name given here until the account has it, whichever way the account got the look", () => {
    // Renamed while it goes up, or after an upload whose answer was lost, or saved from another device.
    const local = renamePending([b, a], a.id, "Court date");
    assert.deepEqual(looksToUpload(local, []).map((l) => l.name), ["Court date", b.name], "still a look to upload while the account lacks it");
    assert.deepEqual(namesToSend(local, [a]).map((l) => l.name), ["Court date"]);
    const waiting = pendingAfter(local, [a]);
    assert.deepEqual(waiting, [b, { ...a, name: "Court date", renamed: true, nameOnly: true }]);
    assert.deepEqual(parseSavedLooks(JSON.stringify(waiting.slice(1))), waiting.slice(1), "also after a reload");
    assert.deepEqual(looksToShow([a], local).map((l) => [l.id, l.name]), [[b.id, b.name], [a.id, "Court date"]]);

    // Over once the account has the name, or had the look and no longer does.
    const [, name] = waiting;
    assert.deepEqual(looksToUpload([name], []), []);
    assert.deepEqual(pendingAfter([name], [{ ...a, name: "Court date" }]), []);
    assert.deepEqual(pendingAfter([name], []), []);
    assert.deepEqual(looksToShow([], [name]), []);
  });

  it("does not put its first name back on a look that was renamed elsewhere", () => {
    const elsewhere = { ...a, name: "Court date" };
    assert.deepEqual(namesToSend([a], [elsewhere]), []);
    assert.deepEqual(pendingAfter([a], [elsewhere]), []);
    assert.equal(looksToShow([elsewhere], [a])[0].name, "Court date");
  });

  it("uploads only local looks the server lacks, oldest first", () => {
    const c = { ...a, id: "milk-bath:-", templateId: "milk-bath", savedAt: "2026-10-03T00:00:00.000Z" };
    assert.deepEqual(looksToUpload([c, b, a], [a]).map((l) => l.id), [b.id, c.id]);
  });

  it("merges server and local looks newest first without duplicates", () => {
    assert.deepEqual(mergeSavedLooks([a], [b, a]).map((l) => l.id), [b.id, a.id]);
  });
});

describe("a save the API does not take", () => {
  const options = [
    { id: "a", name: "Oldest", savedAt: "2026-01-01T00:00:00.000Z", shared: true },
    { id: "b", name: "Next", savedAt: "2026-02-01T00:00:00.000Z", shared: false },
  ];

  it("asks for room when the account is full, or the chosen look has a share link", () => {
    for (const code of ["saved_looks_full", "saved_look_shared"]) {
      assert.deepEqual(saveFailure({ status: 409, body: { code, looks: options } }), { kind: "full", options });
    }
  });

  it("keeps a look on this device only when the server could take it later", () => {
    for (const error of [new TypeError("Failed to fetch"), { status: 500 }, { status: 401 }, { status: 429 }, undefined]) {
      assert.deepEqual(saveFailure(error), { kind: "later" });
    }
    for (const status of [400, 409, 413]) assert.deepEqual(saveFailure({ status }), { kind: "rejected" });
  });

  it("suggests the oldest look without a share link, and none when all are shared", () => {
    assert.equal(suggestedReplacement(options), "b");
    assert.equal(suggestedReplacement([options[0]]), null);
  });
});
