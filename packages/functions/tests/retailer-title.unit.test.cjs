const test = require("node:test");
const assert = require("node:assert/strict");
const {
  GENERIC_NAME_WORDS,
  isGenericRetailerName,
  parseBrandStoreTitle,
  parseConnectorTitle,
  parseRetailerTitle,
  RETAILER_LINE_REGEX,
  RETAILER_SET_REGEX,
} = require("../dist/lib/connectors/retailer-title");

// Titles are real Beyond Polish, Harlow & Co and Hypnotic Polish titles (2026-11-08).
const p = parseRetailerTitle;

function partial(actual, expected) {
  assert.ok(actual, "expected a parse result");
  for (const [k, v] of Object.entries(expected)) assert.equal(actual[k], v, k);
}

test("parses line, shade and vendor code", () => {
  partial(p("OPI Nail Lacquer - No Room for the Blues 0.5 oz - #NLB83", "OPI"), {
    shadeName: "No Room for the Blues", productLine: "Nail Lacquer", vendorCode: "NLB83", isSet: false,
  });
  partial(p("OPI Infinite Shine - Pink In Bio - #ISLS001", "OPI"), {
    shadeName: "Pink In Bio", productLine: "Infinite Shine", vendorCode: "ISLS001",
  });
  partial(p("Zoya - Fairleigh .5 oz. - #ZP1210", "Zoya"), {
    shadeName: "Fairleigh", productLine: null, vendorCode: "ZP1210",
  });
  partial(p("Essie Eternal Optimist 0.5 oz - #144", "Essie"), { shadeName: "Eternal Optimist", vendorCode: "144" });
  partial(p("CND - Vinylux Candlelight 0.5 oz - #387", "CND"), {
    shadeName: "Vinylux Candlelight", productLine: null,
  });
  partial(p("KBShimmer - Nail Polish - Mix It Up", "KBShimmer"), { shadeName: "Mix It Up", productLine: "Nail Polish" });
  partial(p("Cirque Colors - Nail Polish - Morningtide 0.37 oz", "Cirque Colors"), { shadeName: "Morningtide" });
  partial(p("Londontown - Lakur Enhanced Colour - Dream State 0.4 oz", "Londontown"), {
    shadeName: "Dream State", productLine: "Lakur Enhanced Colour",
  });
  partial(p("butter LONDON - Pure Colour - Hottie Tottie - 21X Nail Lacquer", "butter LONDON"), {
    shadeName: "Hottie Tottie", productLine: "Pure Colour",
  });
  partial(p("ella+mila - Pirouette - .45oz", "ella+mila"), { shadeName: "Pirouette" });
  partial(p("Sundays - Nail Polish - No. 38", "Sundays"), { shadeName: "No. 38" });
  partial(p("*PRE-ORDER* Cuticula Nail Lacquer - Broken Fairytales", "Cuticula Nail Lacquer"), {
    shadeName: "Broken Fairytales",
  });
  partial(p("Cosmic Polish - Beyond the Infinite (Magnetic)", "Cosmic Polish"), {
    shadeName: "Beyond the Infinite",
  });
  partial(p("Highline", "ILNP"), { shadeName: "Highline", productLine: null, vendorCode: null });
});

test("a #code followed by a size is the vendor code, never the shade name (#552)", () => {
  // Beyond Polish, 2026-12: this title used to parse to the shade "#Zp1300" with the code "MERRITT".
  partial(p("Zoya - Merritt 5 Oz. - #Zp1300 .5 oz. - #MERRITT", "Zoya"), {
    shadeName: "Merritt", productLine: null, vendorCode: "Zp1300", isSet: false,
  });
  partial(p("Zoya - Merritt .5 oz. - #ZP1300 .5 oz.", "Zoya"), { shadeName: "Merritt", vendorCode: "ZP1300" });
  partial(p("Zoya - Nail Polish - Merritt - #ZP1300 (15ml)", "Zoya"), {
    shadeName: "Merritt", productLine: "Nail Polish", vendorCode: "ZP1300",
  });
  // Only a sized code: read as before #552, the code is the name, so the listing is not dropped.
  partial(p("Zoya - #Zp1300 .5 oz.", "Zoya"), { shadeName: "#Zp1300", vendorCode: null });
});

test("text after the vendor code is a note, never the shade name (Beyond Polish OPIcons, #552)", () => {
  // Beyond Polish, 2026-12: twelve polishes used to share the shades "OPIcons Spring 2026" / "26".
  assert.deepEqual(p("OPI Nail Lacquer - Big Apple Energy 0.5 oz - #NLS072 - OPIcons Spring 2026", "OPI"), {
    shadeName: "Big Apple Energy", productLine: "Nail Lacquer", vendorCode: "NLS072", isSet: false,
  });
  partial(p("OPI Nail Lacquer - Lincoln Park After Brunch 0.5 oz - #NLS071 - OPIcons Spring 26", "OPI"), {
    shadeName: "Lincoln Park After Brunch", vendorCode: "NLS071",
  });
  partial(p("Zoya - Merritt .5 oz. - #ZP1300 .5 oz. - Fall Fling", "Zoya"), { shadeName: "Merritt", vendorCode: "ZP1300" });
  // The long dash of one of those titles separates like a hyphen.
  assert.deepEqual(p("OPI Nail Lacquer \u2013 OPI\u2019m a Bubble Bunny 0.5 oz - #NLS061 - OPIcons Spring 2026", "OPI"), {
    shadeName: "OPI\u2019m a Bubble Bunny", productLine: "Nail Lacquer", vendorCode: "NLS061", isSet: false,
  });
});

test("a code that comes before the name leaves the name where it is", () => {
  partial(p("OPI - #NLB83 - No Room for the Blues", "OPI"), { shadeName: "No Room for the Blues", vendorCode: "NLB83" });
  partial(p("OPI Nail Lacquer - #NLB83 - No Room for the Blues", "OPI"), {
    shadeName: "No Room for the Blues", productLine: "Nail Lacquer",
  });
  // Only a collection stands before the code: it is not a name, so the one after it is.
  partial(p("OPI - Fall 2024 - #NLB83 - No Room for the Blues", "OPI"), { shadeName: "No Room for the Blues" });
  partial(p("OPI - OPIcons Spring 2026 - #NLS072 - Big Apple Energy", "OPI"), { shadeName: "Big Apple Energy", vendorCode: "NLS072" });
  partial(p("OPI - Endless Summer 69 - #NL123 - Retro", "OPI"), { shadeName: "Endless Summer 69" });
  // Only a dated name gives way: "Foxy" may be the shade, and two dated ones say nothing.
  partial(p("OPI - Foxy - #NLS072 - Big Apple Energy", "OPI"), { shadeName: "Foxy" });
  partial(p("OPI - Desert Spring 2026 - #NLS072 - OPIcons Spring 2026", "OPI"), { shadeName: "Desert Spring 2026" });
  // A set stays a set when the word comes after the code.
  partial(p("OPI - Big Apple Energy - #NLS072 - Gift Set", "OPI"), { isSet: true });
});

test("a sized # segment without a digit is a hashtag-style shade name, as before #552", () => {
  assert.deepEqual(p("Orly Nail Lacquer - #Selfie .6 oz - #2000123", "Orly"), {
    shadeName: "#Selfie", productLine: "Nail Lacquer", vendorCode: "2000123", isSet: false,
  });
  assert.deepEqual(p("Orly - #Selfie 0.6 oz", "Orly"), {
    shadeName: "#Selfie", productLine: null, vendorCode: null, isSet: false,
  });
});

test("the sized-code rule never leaves a line, collection or size segment as the shade (#552)", () => {
  // Read as before the rule: the code stays the name, so two DND numbers never share "Nail Lacquer".
  assert.deepEqual(p("DND - Nail Lacquer - #12 .5 oz", "DND"), {
    shadeName: "#12", productLine: "Nail Lacquer", vendorCode: null, isSet: false,
  });
  assert.deepEqual(p("DND - Nail Lacquer - #15 .5 oz", "DND"), {
    shadeName: "#15", productLine: "Nail Lacquer", vendorCode: null, isSet: false,
  });
  assert.deepEqual(p("Zoya - Fall 2024 - #ZP1300 .5 oz.", "Zoya"), {
    shadeName: "#ZP1300", productLine: null, vendorCode: null, isSet: false,
  });
  // The brand repeated is not a shade name either.
  partial(p("Zoya - Zoya - #ZP1300 .5 oz.", "Zoya"), { shadeName: "#ZP1300", vendorCode: null });
  partial(p("Lippmann - Lippmann - #20408 .5 oz.", "Deborah Lippmann", ["Lippmann"]), { shadeName: "#20408" });
  // No sized code here, so the title reads as it always did; the code-name repair skips "Mini".
  assert.deepEqual(p("Zoya - Mini 0.25 oz - #ZP100", "Zoya"), {
    shadeName: "Mini", productLine: null, vendorCode: "ZP100", isSet: false,
  });
  // A real name made partly of generic words keeps the rule.
  partial(p("Zoya - Mini Skirt .5 oz. - #ZP1300 .5 oz.", "Zoya"), { shadeName: "Mini Skirt", vendorCode: "ZP1300" });
  partial(p("Zoya - Fall In Love - #ZP1300 .5 oz.", "Zoya"), { shadeName: "Fall In Love", vendorCode: "ZP1300" });
});

test("isGenericRetailerName: only line, collection, set or size words, numbers, or the brand", () => {
  for (const name of [
    "Nail Lacquer", "Fall 2024", "Mini", "Mini 0.25 oz", "Infinite Shine", "Gel Couture", "Long-Wear Gel Polish",
    "Holiday Collection", "Summer 2025 Limited Edition", "Full Size 15ml", "Travel Size", "New Colour", "2024", "",
    // Label text by the create card's rule (#569): a finish or product word on its own.
    "Holographic", "Glitter", "Vegan Nail Polish", "Vernis \u00e0 ongles", "Nail Varnish",
  ]) {
    assert.equal(isGenericRetailerName(name), true, name);
  }
  for (const name of [
    "Merritt", "Mini Skirt", "Fall In Love", "Winter Wonderland", "Polish Me Crazy", "Lacquer Up", "Cooper Mini",
    "Set Sail", "Spring Fling", "New Year", "No. 38", "Lucky #7", "Vinylux Candlelight", "#Selfie", "Top Coat",
    "Nail Hardener", "Sheer Glow", "Glitter Bomb", "Holo Taco", "Winter Chrome", "\u685c",
  ]) {
    assert.equal(isGenericRetailerName(name), false, name);
  }
  // The brand, whatever its case, punctuation and spacing.
  assert.equal(isGenericRetailerName("Zoya", "Zoya"), true);
  assert.equal(isGenericRetailerName("butter  london", "butter LONDON"), true);
  assert.equal(isGenericRetailerName("Bees Knees", "Bee's Knees"), true);
  assert.equal(isGenericRetailerName("Zoya"), false);
  assert.equal(isGenericRetailerName("Zoya", null), false);
  assert.equal(isGenericRetailerName("Merritt", "Zoya"), false);
  assert.ok(GENERIC_NAME_WORDS.includes("nail") && GENERIC_NAME_WORDS.includes("fall"));
});

test("picks the vendor code among several # segments", () => {
  // A # segment repeating the shade name is a hashtag, not a code.
  partial(p("Zoya - Merritt - #MERRITT", "Zoya"), { shadeName: "Merritt", vendorCode: null });
  partial(p("Zoya - Merritt - #merritt - #ZP1300", "Zoya"), { shadeName: "Merritt", vendorCode: "ZP1300" });
  // A code with a digit wins over one without, wherever it is written.
  partial(p("China Glaze - Skinny Dip 0.5 oz #1122 - #LIMITED", "China Glaze"), { shadeName: "Skinny Dip", vendorCode: "1122" });
  // Unchanged: the last whole-segment code, else the first glued one.
  partial(p("OPI - Big Apple Red - #NLN25 - #ISLN25", "OPI"), { vendorCode: "ISLN25" });
  partial(p("China Glaze - Skinny Dip 0.5 oz #1122.", "China Glaze"), { shadeName: "Skinny Dip", vendorCode: "1122" });
  partial(p("Brand - Lucky #7", "Brand"), { shadeName: "Lucky #7", vendorCode: null });
});

test("flags sets", () => {
  assert.equal(p("OPI - Gel & Lacquer Combo - Metallic Rewind", "OPI").isSet, true);
  assert.equal(p("Lacquer Set - Ella+Mila Pretty In Pink", "Ella+Mila").isSet, true);
  assert.equal(p("KBShimmer - Nail Polish - It's Fall Good Collection", "KBShimmer").isSet, true);
  assert.equal(p("Zoya - Sonnet Fall Collection", "Zoya").isSet, true);
  assert.deepEqual(
    [p("Set Sail", "ILNP"), p("ILNP - Set Sail", "ILNP")].map((r) => [r.shadeName, r.isSet]),
    [["Set Sail", false], ["Set Sail", false]]
  );
});

test("exports the regexes and returns null without a shade", () => {
  assert.ok(RETAILER_LINE_REGEX instanceof RegExp);
  assert.ok(RETAILER_SET_REGEX instanceof RegExp);
  assert.equal(p("", "OPI"), null);
  assert.equal(p("OPI - #NLB83", "OPI"), null);
});

test("an all-line title keeps its last segment as the shade", () => {
  partial(p("Brand - Nail Polish - Lacquer Up", "Brand"), { shadeName: "Lacquer Up", productLine: "Nail Polish" });
});

test("strips the raw vendor prefix when the alias-resolved brand differs from it", () => {
  // Beyond Polish vendor "Lippmann" is aliased to the brand "Deborah Lippmann"; its titles start
  // with the raw vendor.
  partial(p("Lippmann - Celeste", "Deborah Lippmann", ["Lippmann"]), { shadeName: "Celeste" });
  partial(p("Deborah Lippmann - Celeste", "Deborah Lippmann", ["Lippmann"]), { shadeName: "Celeste" });
  partial(p("Sunday Studio - Nail Polish - No. 38", "Sundays", ["Sunday Studio"]), {
    shadeName: "No. 38", productLine: "Nail Polish",
  });
  // A single-segment title keeps the raw vendor in the shade name unless it is stripped.
  partial(p("Lippmann Celeste 0.5 oz", "Deborah Lippmann", ["Lippmann"]), { shadeName: "Celeste" });
  partial(p("Lippmann Celeste 0.5 oz", "Deborah Lippmann"), { shadeName: "Lippmann Celeste" });
});

test("reads a vendor code with a dot, and a code glued to the end of a segment", () => {
  // Beyond Polish, 2026-11-08: "Essie Gel Couture - Strut with it - #182.1", "Essie Skinny Dip 0.5 oz #1122".
  partial(p("Essie Gel Couture - Strut with it - #182.1", "Essie"), {
    shadeName: "Strut with it", productLine: "Gel Couture", vendorCode: "182.1",
  });
  partial(p("Essie Skinny Dip 0.5 oz #1122", "Essie"), { shadeName: "Skinny Dip", vendorCode: "1122" });
  partial(p("Zoya - Laurie .5 oz. - #ZP433", "Zoya"), { shadeName: "Laurie", vendorCode: "ZP433" });
});

test("keeps a short trailing number in the name, and trims a trailing dot from a code", () => {
  const lucky = p("Orly Lucky #7", "Orly");
  partial(lucky, { shadeName: "Lucky #7", vendorCode: null });
  partial(p("Essie Strut with it - #182.1", "Essie"), { vendorCode: "182.1" });
  partial(p("Essie Skinny Dip 0.5 oz #1122.", "Essie"), { shadeName: "Skinny Dip", vendorCode: "1122" });
  partial(p("Essie Skinny Dip - #1122.", "Essie"), { vendorCode: "1122" });
});

test("strips the longest matching brand prefix first (raw vendor before its alias target)", () => {
  // Alias target "Bee's Knees" is a prefix of the raw vendor "Bee's Knees Lacquer": the raw vendor wins,
  // so "Lacquer" never remains as a product line or the start of a shade name.
  partial(p("Bee's Knees Lacquer - The Pond Spirit", "Bee's Knees", ["Bee's Knees Lacquer"]), {
    shadeName: "The Pond Spirit", productLine: null,
  });
  partial(p("Bee's Knees Lacquer Some Shade", "Bee's Knees", ["Bee's Knees Lacquer"]), {
    shadeName: "Some Shade", productLine: null,
  });
});

test("strips trailing notes, Refill, Mini and sizes anywhere in a segment (Hypnotic / Beyond Polish 2026-11-08)", () => {
  partial(p("KBShimmer - Clearly On Top Quick Dry Top Coat 2oz (59ml) Refill", "KBShimmer"), {
    shadeName: "Clearly On Top Quick Dry Top Coat",
  });
  partial(p("Glisten & Glow - Refill Top Coat bottle 60 ml (2 oz)", "Glisten & Glow"), {
    shadeName: "Refill Top Coat bottle",
  });
  partial(p("Picture Polish - Always (Discontinued, last chance)", "Picture Polish"), { shadeName: "Always" });
  partial(p("Picture Polish - Always (Discontinued)", "Picture Polish"), { shadeName: "Always" });
  partial(p("Cirque Colors - Jammin' Out (LE)", "Cirque Colors"), { shadeName: "Jammin' Out" });
  partial(p("Cirque Colors - Jammin' Out (Limited Edition)", "Cirque Colors"), { shadeName: "Jammin' Out" });
  partial(p("Starrily - Golden Starlight (Reflective)", "Starrily"), { shadeName: "Golden Starlight" });
  partial(
    p("*PRE-ORDER* Cuticula Nail Lacquer - Limitless Quick Dry Top Coat (Unscented)", "Cuticula", ["Cuticula Nail Lacquer"]),
    { shadeName: "Limitless Quick Dry Top Coat", productLine: null }
  );
  partial(p("butter LONDON - Patent Shine - Empire Red Mini - 10X Nail Lacquer", "butter LONDON"), {
    shadeName: "Empire Red", productLine: "Patent Shine",
  });
  // Mini after a one-word name is part of the name.
  partial(p("Brand - Cooper Mini", "Brand"), { shadeName: "Cooper Mini" });
  partial(p("Brand - Ruby Red 0.5 fl oz", "Brand"), { shadeName: "Ruby Red" });
});

test("parseBrandStoreTitle parses only a title that starts with the brand, the raw vendor or a line word", () => {
  // A first segment that is not the brand is part of the shade name.
  partial(parseBrandStoreTitle("Polish Me Crazy - Pink", "Example Lacquer"), {
    shadeName: "Polish Me Crazy - Pink", productLine: null, vendorCode: null,
  });
  partial(parseBrandStoreTitle("Nail Lacquer - Red", "Example Lacquer"), { shadeName: "Red" });
  partial(parseBrandStoreTitle("Night Swim - Holo", "Example Lacquer"), {
    shadeName: "Night Swim - Holo", productLine: null, vendorCode: null,
  });
  partial(parseBrandStoreTitle("  Night Swim – Holo ", "Example Lacquer"), { shadeName: "Night Swim – Holo" });
  partial(parseBrandStoreTitle("OPI Nail Lacquer - Big Apple Red", "OPI"), {
    shadeName: "Big Apple Red", productLine: "Nail Lacquer",
  });
  partial(parseBrandStoreTitle("Zoya Nail Polish - Aurora", "Zoya"), { shadeName: "Aurora" });
  // En and em dashes separate like a hyphen.
  partial(parseBrandStoreTitle("Picture Polish – Atomic", "Picture Polish"), { shadeName: "Atomic" });
  partial(parseBrandStoreTitle("Picture Polish — Atomic", "picture polish"), { shadeName: "Atomic" });
  // The raw vendor when an alias renamed it.
  partial(parseBrandStoreTitle("Lippmann - Celeste", "Deborah Lippmann", "Lippmann"), { shadeName: "Celeste" });
  // A title starting with a line word.
  partial(parseBrandStoreTitle("Nail Lacquer - Big Apple Red - #NLA16", "OPI"), {
    shadeName: "Big Apple Red", vendorCode: "NLA16",
  });
  partial(parseBrandStoreTitle("Infinite Shine - Big Apple Red", "OPI"), { shadeName: "Big Apple Red" });
  // A one-segment title still loses its size and code.
  partial(parseBrandStoreTitle("Aurora 15ml #ZP123", "Zoya"), { shadeName: "Aurora", vendorCode: "ZP123" });
  assert.equal(parseBrandStoreTitle("   ", "Zoya"), null);
});

test("parseConnectorTitle reads brand stores with parseBrandStoreTitle and everything else with parseRetailerTitle", () => {
  partial(parseConnectorTitle("Night Swim - Holo", "Example Lacquer", "brand"), { shadeName: "Night Swim - Holo" });
  partial(parseConnectorTitle("Night Swim - Holo", "Example Lacquer", "retailer"), { shadeName: "Holo" });
  partial(parseConnectorTitle("Night Swim - Holo", "Example Lacquer", "feed"), { shadeName: "Holo" });
});
