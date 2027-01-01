import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PublicLookResponse } from "swatchwatch-shared";
import {
  LOOK_SHARE_PRIVACY_NOTE,
  copiedShoppingList,
  lookShareTitle,
  publicLookDescription,
  publicLookDetailSteps,
  publicLookName,
  publicLookOwnerLine,
  publicLookVibeLine,
  publicStepLabel,
} from "./look-share";
import { applicationOrder, finishNotes } from "./looks-detail";
import { LOOK_TEMPLATES, type LookStep } from "./looks";

const TEMPLATE = LOOK_TEMPLATES[0];

const LOOK: PublicLookResponse = {
  displayName: "Sam",
  templateId: TEMPLATE.id,
  vibe: { occasion: "date", mood: "bold", finish: "matte" },
  steps: [
    { role: "base", brand: "Holo Taco", name: "Matte Black", finishes: ["matte"], hex: "#111111", estimated: false, topper: false, imageUrl: null },
    { role: "accent", brand: null, name: null, finishes: [], hex: "#ABCDEF", estimated: false, topper: false, imageUrl: null },
  ],
};

describe("public look content", () => {
  it("names the look and steps from the built-in template, not from saved text", () => {
    assert.equal(publicLookName(TEMPLATE.id), TEMPLATE.name);
    assert.equal(publicLookName("not-a-template"), "A nail look");
    const baseLabel = TEMPLATE.steps.find((s) => s.role === "base")?.label;
    assert.equal(publicStepLabel(TEMPLATE.id, "base"), baseLabel);
    assert.equal(publicStepLabel("not-a-template", "topper"), "Topper");
  });

  it("labels a look's two accents by position, not both with the first accent's label", () => {
    const template = LOOK_TEMPLATES.find((t) => t.id === "french-modern")!;
    const accentLabels = template.steps.filter((s) => s.role === "accent").map((s) => s.label);
    assert.equal(accentLabels.length, 2, "setup: two accents");
    const chip = { brand: null, name: null, finishes: [], estimated: false, topper: false, imageUrl: null };
    const look: PublicLookResponse = {
      ...LOOK,
      templateId: template.id,
      steps: [
        { ...chip, role: "base", hex: "#F2DCD5" },
        { ...chip, role: "accent", hex: "#FFFFFF" },
        { ...chip, role: "accent", hex: "#D98A9E" },
      ],
    };
    assert.deepEqual(publicLookDetailSteps(look).map((s) => s.label), ["Base", ...accentLabels]);
    assert.equal(publicStepLabel(template.id, "accent", 1), accentLabels[1]);
    assert.equal(publicStepLabel(template.id, "accent", 2), "Accent");
  });

  it("shows the owner's display name or a generic line", () => {
    assert.equal(publicLookOwnerLine("Sam"), "Shared by Sam");
    assert.equal(publicLookOwnerLine("   "), "Shared from SwatchWatch");
    assert.equal(publicLookOwnerLine(null), "Shared from SwatchWatch");
  });

  it("describes the vibe", () => {
    const line = publicLookVibeLine(LOOK.vibe);
    assert.equal(line.split(" · ").length, 3);
    assert.equal(publicLookVibeLine({ ...LOOK.vibe, finish: null }).split(" · ").length, 2);
  });

  it("feeds the drawer's application order and finish notes, with chips named by their color", () => {
    const steps = publicLookDetailSteps(LOOK);
    assert.equal(steps[0].polish?.name, "Matte Black");
    assert.equal(steps[1].polish, null);
    assert.equal(steps[1].targetHex, "#ABCDEF");
    const order = applicationOrder({ steps });
    assert.equal(order[0].kind, "base-coat");
    assert.match(order.find((s) => s.kind === "base")!.text, /Matte Black — Holo Taco/);
    assert.match(order.find((s) => s.kind === "accent")!.text, /any pale blue shade/);
    assert.match(order.at(-1)!.text, /matte top coat/);
    assert.deepEqual(finishNotes({ steps }).map((n) => n.finish), ["matte"]);
  });
});

describe("owner share link", () => {
  it("heads the message with the look's own title, never with its owner's name for it", () => {
    const renamed = { ...LOOK, name: "Zoe's private party" };
    assert.equal(lookShareTitle(renamed), `${TEMPLATE.name}, a nail look`);
    assert.equal(lookShareTitle({ ...renamed, templateId: "retired" }), "A nail look");
  });

  it("copies the list of what to add under that title too, also for a retired template", () => {
    const steps = [{ role: "accent", label: "Tip", hex: "#FFFFFF", targetHex: "#FFFFFF", polish: null, source: "template", distance: null, alternatives: [] }] as const;
    const renamed = { templateId: TEMPLATE.id, name: "Zoe's private party", steps: [...steps] as unknown as LookStep[] };
    for (const templateId of [TEMPLATE.id, "retired"]) {
      const text = copiedShoppingList({ ...renamed, templateId });
      assert.doesNotMatch(text, /Zoe/);
      assert.match(text, templateId === "retired" ? /^Shopping list for A nail look\nTip: any white shade/ : /^Shopping list for /);
    }
  });

  it("tells the owner what is and isn't shared", () => {
    for (const phrase of ["display name", "email", "the name you gave the look", "own", "notes", "prices", "color only", "index", "deleting the saved look"]) {
      assert.ok(LOOK_SHARE_PRIVACY_NOTE.includes(phrase), phrase);
    }
  });
});

describe("a shared look from a computed trend set (#999)", () => {
  const chip = (role: "base" | "accent", hex: string) => ({ role, brand: null, name: null, finishes: [], hex, estimated: false, topper: false, imageUrl: null });
  const look = {
    displayName: null,
    templateId: "arriving-now-0123abcd-gradient",
    vibe: { occasion: "everyday", mood: "bold", finish: null },
    steps: [chip("base", "#1E4D3A"), chip("accent", "#F4C2C2"), chip("accent", "#1F3A93")],
  } as const;

  it("keeps its name, description, labels and colors, though the set has other colors by now", () => {
    assert.equal(publicLookName(look.templateId, look.steps), "Arriving now: Gradient");
    assert.equal(publicLookDescription(look.templateId, look.steps), "Dark green melting into pale pink, with one dark blue accent nail.");
    const steps = publicLookDetailSteps({ ...look, steps: [...look.steps] });
    assert.deepEqual(steps.map((s) => [s.label, s.targetHex]), [["Base", "#1E4D3A"], ["Gradient", "#F4C2C2"], ["Accent nail", "#1F3A93"]]);
  });
});
