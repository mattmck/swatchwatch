const test = require("node:test");
const assert = require("node:assert/strict");
const {
  INGESTED_BRAND_ID_SQL,
  findIngestedBrandId,
  findShadeForIngestedName,
  renameShadeToCleanName,
  SHADE_BY_RAW_TITLE_SQL,
  findShadeByRawTitle,
  isRawTitleDuplicate,
  classifyMaterializedCategory,
} = require("../dist/lib/ingestion-repo.js");

function fakeClient(responders) {
  const calls = [];
  return {
    calls,
    async query(text, values) {
      calls.push({ text, values });
      for (const r of responders) {
        const rows = r(text, values);
        if (rows) return { rows };
      }
      return { rows: [] };
    },
  };
}

const shadeNamed = (known) => (text, values) =>
  /FROM shade\b/.test(text) && /shade_name_canonical/.test(text)
    ? known[String(values[1]).toLowerCase()] !== undefined
      ? [{ shadeId: known[String(values[1]).toLowerCase()] }]
      : []
    : null;

test("brand id SQL matches the canonical name, then aliases, lowest id first", () => {
  const sql = INGESTED_BRAND_ID_SQL("$1");
  assert.match(sql, /lower\(b\.name_canonical\) = lower\(\$1\)/);
  assert.match(sql, /brand_alias/);
  assert.match(sql, /ORDER BY candidate\.rank, candidate\.brand_id/);
});

test("a brand found only through an alias returns its id and creates no brand", async () => {
  const client = fakeClient([(text) => (/brand_alias/.test(text) ? [{ brandId: 42 }] : null)]);
  assert.equal(await findIngestedBrandId(client, "Cracked"), 42);
  assert.ok(client.calls.every((c) => !/INSERT INTO brand/.test(c.text)));
});

test("no brand name or alias match returns null", async () => {
  assert.equal(await findIngestedBrandId(fakeClient([() => [{ brandId: null }]]), "Nope"), null);
});

test("a shade found by raw title is flagged and renamed with an alias", async () => {
  const client = fakeClient([shadeNamed({ "sniff test ppu": 7 })]);
  const found = await findShadeForIngestedName(client, {
    brandId: 1, name: "Sniff Test", rawTitle: "Sniff Test PPU", finish: "creme", collection: null,
  });
  assert.deepEqual(found, { shadeId: 7, matchedRaw: true, spellingDiffers: false });
  assert.equal(client.calls.length, 2);
  await renameShadeToCleanName(client, 7, "Sniff Test", "Sniff Test PPU");
  const update = client.calls[2];
  assert.match(update.text, /UPDATE shade SET shade_name_canonical/);
  assert.deepEqual(update.values, [7, "Sniff Test"]);
  const alias = client.calls[3];
  assert.match(alias.text, /INSERT INTO shade_alias[\s\S]*ON CONFLICT DO NOTHING/);
  assert.deepEqual(alias.values, [7, "Sniff Test PPU"]);
});

test("a shade found by the clean name is not flagged for rename", async () => {
  const client = fakeClient([shadeNamed({ "sniff test": 5 })]);
  const found = await findShadeForIngestedName(client, {
    brandId: 1, name: "Sniff Test", rawTitle: "Sniff Test PPU", finish: null, collection: null,
  });
  assert.deepEqual(found, { shadeId: 5, matchedRaw: false, spellingDiffers: false });
  assert.equal(client.calls.length, 1);
});

test("with both shades present the clean-name shade wins", async () => {
  const client = fakeClient([shadeNamed({ "sniff test": 5, "sniff test ppu": 7 })]);
  const found = await findShadeForIngestedName(client, {
    brandId: 1, name: "Sniff Test", rawTitle: "Sniff Test PPU", finish: null, collection: null,
  });
  assert.equal(found.shadeId, 5);
  assert.equal(found.matchedRaw, false);
});

test("a missing or identical raw title issues a single shade query", async () => {
  for (const rawTitle of [null, "sniff test"]) {
    const client = fakeClient([]);
    const found = await findShadeForIngestedName(client, {
      brandId: 1, name: "Sniff Test", rawTitle, finish: null, collection: null,
    });
    assert.equal(found, null);
    assert.equal(client.calls.length, 1);
  }
});

test("the raw-title lookup never matches private or merged shades", async () => {
  assert.match(SHADE_BY_RAW_TITLE_SQL, /status <> 'user_submitted'/);
  assert.match(SHADE_BY_RAW_TITLE_SQL, /merged_into_shade_id IS NULL/);
  const client = fakeClient([shadeNamed({ "sniff test ppu": 7 })]);
  await findShadeForIngestedName(client, {
    brandId: 1, name: "Sniff Test", rawTitle: "Sniff Test PPU", finish: null, collection: null,
  });
  // The by-name lookup still reaches a private shade, but only by its own spelling (#552).
  assert.doesNotMatch(client.calls[0].text, /AND status <> 'user_submitted'\n/);
  assert.match(
    client.calls[0].text,
    /AND \(status <> 'user_submitted' OR lower\(shade_name_canonical\) = lower\(\$2::text\)\)/
  );
  // The private-shade rule itself is run against Postgres in tests/name-duplicates.e2e.test.cjs.
  assert.match(client.calls[0].text, /ORDER BY \(status = 'user_submitted'\), /);
  assert.match(client.calls[1].text, /status <> 'user_submitted'/);
  assert.match(client.calls[1].text, /merged_into_shade_id IS NULL/);
});

test("another spelling of the name is not matched across differing vendor codes (#552)", async () => {
  const rows = (list) => fakeClient([(text) => (/ORDER BY \(status = 'user_submitted'\)/.test(text) ? list : null)]);
  const args = { brandId: 1, name: "Big Apple Red!", rawTitle: null, finish: null, collection: null, vendorCode: "ISLN25" };
  const lacquer = { shadeId: 5, name: "Big Apple Red", aliases: ["NLN25", "Apple"] };
  const shine = { shadeId: 6, name: "Big Apple Red", aliases: ["isln25"] };
  // The other product's shade is passed over; the next row with the record's code is taken.
  assert.equal(await findShadeForIngestedName(rows([lacquer]), args), null);
  const byKey = { matchedRaw: false, spellingDiffers: true };
  assert.deepEqual(await findShadeForIngestedName(rows([lacquer, shine]), args), { shadeId: 6, ...byKey });
  // No code on either side, or the record's own spelling: matched as before.
  assert.deepEqual(await findShadeForIngestedName(rows([lacquer]), { ...args, vendorCode: null }), { shadeId: 5, ...byKey });
  assert.deepEqual(await findShadeForIngestedName(rows([{ ...lacquer, aliases: ["Apple"] }]), args), { shadeId: 5, ...byKey });
  assert.deepEqual(
    await findShadeForIngestedName(rows([{ ...lacquer, name: "BIG APPLE RED!" }]), args),
    { shadeId: 5, matchedRaw: false, spellingDiffers: false }
  );
  // A short code keeps shades apart too, and an alias that respells the name is not a code.
  const short = { ...args, name: "Cherry!", vendorCode: "402" };
  assert.equal(await findShadeForIngestedName(rows([{ shadeId: 8, name: "Cherry", aliases: ["401"] }]), short), null);
  assert.deepEqual(
    await findShadeForIngestedName(rows([{ shadeId: 9, name: "E = mc\u00b2", aliases: ["E=mc^2"] }]), {
      ...args,
      name: "E=MC^2",
      vendorCode: "NL77",
    }),
    { shadeId: 9, ...byKey }
  );
});

test("another spelling of the raw title is not matched across differing vendor codes (#552)", async () => {
  const rows = (list) => fakeClient([(text) => (/AND status <> 'user_submitted'/.test(text) ? list : null)]);
  const stored = { shadeId: 5, name: "OPI Nail Lacquer \u2014 Big Apple Red \u2014 #ISLN25", aliases: ["NLN25"] };
  const args = {
    brandId: 1,
    name: "Big Apple Red",
    rawTitle: "OPI Nail Lacquer - Big Apple Red - #ISLN25",
    finish: null,
    collection: null,
    vendorCode: "ISLN25",
  };
  // The dashes differ, the key is the same, the stored shade carries another code: another product.
  assert.equal(await findShadeByRawTitle(rows([stored]), args), null);
  assert.equal((await findShadeForIngestedName(rows([stored]), args)), null);
  // The title's own spelling, a shade without a code, or a record without one: matched as before.
  assert.equal(await findShadeByRawTitle(rows([{ ...stored, name: args.rawTitle.toUpperCase() }]), args), 5);
  assert.equal(await findShadeByRawTitle(rows([{ ...stored, aliases: [] }]), args), 5);
  assert.equal(await findShadeByRawTitle(rows([stored]), { ...args, vendorCode: null }), 5);
  // A raw match under another spelling says so, so the same-source collision check runs for it too.
  const codeless = { ...stored, aliases: [] };
  assert.deepEqual(await findShadeForIngestedName(rows([codeless]), args), { shadeId: 5, matchedRaw: true, spellingDiffers: true });
  assert.deepEqual(await findShadeForIngestedName(rows([{ ...codeless, name: args.rawTitle.toUpperCase() }]), args), {
    shadeId: 5, matchedRaw: true, spellingDiffers: false,
  });
  // The next row that is this product is taken.
  assert.equal(await findShadeByRawTitle(rows([stored, { ...stored, shadeId: 6, aliases: ["ISLN25"] }]), args), 6);
});

test("raw-title duplicate detection compares the raw shade with the matched one", async () => {
  const client = fakeClient([shadeNamed({ "sniff test ppu": 7 })]);
  const rawId = await findShadeByRawTitle(client, {
    brandId: 1, name: "Sniff Test", rawTitle: "Sniff Test PPU", finish: null, collection: null,
  });
  assert.equal(rawId, 7);
  assert.equal(isRawTitleDuplicate(5, rawId), true);
  assert.equal(isRawTitleDuplicate(7, rawId), false);
  assert.equal(isRawTitleDuplicate(5, null), false);
  const none = await findShadeByRawTitle(fakeClient([]), {
    brandId: 1, name: "Sniff Test", rawTitle: "sniff test", finish: null, collection: null,
  });
  assert.equal(none, null);
});

test("the stored category reads the raw product title (coat names survive the clean name)", () => {
  const category = classifyMaterializedCategory({
    name: "One of a Kind",
    rawTitle: "Base Coat by Vibrant Scents | One of a Kind",
    finishes: [],
    productType: "IPU",
    tags: [],
  });
  assert.equal(category, "base_coat");
});
