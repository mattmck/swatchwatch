/**
 * The catalog's one name key: two shade names of a brand are the same name when their keys are
 * equal. Ingestion looks shades up by it (#552), so `You're A Doll` / `You’re A Doll`, a trailing
 * `!`, `&` versus `and`, and `E=mc^2` versus `E = mc²` are one name.
 *
 * Postgres computes the same key as `shade_name_key(text)` and stores it in the generated column
 * `shade.name_key` (migration 20261224020636906_shade-name-key). The two implementations must
 * agree: change them together, add the case to `SHADE_NAME_KEY_EXAMPLES` (asserted here and run
 * through the SQL function by `packages/functions/tests/shade-name-key.e2e.test.cjs`), and ship a
 * migration that redefines the function and rewrites the column (a generated column is not
 * recomputed when its function changes).
 *
 * Pure TypeScript with no Node or DOM APIs, so it runs on Hermes.
 */

const ASCII_UPPER = /[A-Z]/g;

/** Lower-cases `A-Z` only, exactly like the SQL `translate()` (no locale rules). */
function asciiLower(text: string): string {
  return text.replace(ASCII_UPPER, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

/**
 * The name key, in this order (the SQL function runs the same steps):
 * 1. `® ™ © ℠` dropped (before NFKD, which would spell `™` out as "TM");
 * 2. NFKD (accents become separate marks, `²` becomes `2`, full-width forms become ASCII);
 * 3. `A-Z` lower-cased;
 * 4. `&` → ` and `;
 * 5. `(r)`, `(tm)`, `(c)` dropped;
 * 6. everything that is not `a-z0-9` removed (spaces, punctuation, apostrophes, accents).
 *
 * A name with no letter or digit at all (`♥`, `!!!`, `星`) would be empty after step 6; its key is
 * `=` followed by the name with spaces, tabs and line breaks removed and `A-Z` lower-cased, so two
 * different symbol names never share a key. An empty or blank name has the key `""`, which no
 * lookup should match on.
 *
 * For every name with a letter or digit the key equals `normalizeMatchText(name)`, the bottle
 * text matcher's comparison key.
 */
export function shadeNameKey(name: string): string {
  const text = name ?? "";
  const key = asciiLower(text.replace(/[®™©℠]/g, "").normalize("NFKD"))
    .replace(/&/g, " and ")
    .replace(/\((?:r|tm|c)\)/g, "")
    .replace(/[^a-z0-9]+/g, "");
  if (key !== "") return key;
  const bare = asciiLower(text.replace(/[ \t\n\r]+/g, ""));
  return bare === "" ? "" : `=${bare}`;
}

/**
 * Names and their expected keys: the shared fixture the TypeScript test asserts and the SQL
 * parity test runs through `shade_name_key()`. The same table is in the migration's comments.
 */
export const SHADE_NAME_KEY_EXAMPLES: ReadonlyArray<readonly [name: string, key: string]> = [
  ["Curtain Call", "curtaincall"],
  ["  curtain   CALL ", "curtaincall"],
  ["You're A Doll", "youreadoll"],
  ["You\u2019re A Doll", "youreadoll"],
  ["You`re A Doll!", "youreadoll"],
  ["Sip Back & Relax", "sipbackandrelax"],
  ["Sip Back And Relax", "sipbackandrelax"],
  ["R&B", "randb"],
  ["E=mc^2", "emc2"],
  ["E = mc\u00B2", "emc2"],
  ["H\u2082O", "h2o"],
  ["Cr\u00E8me Br\u00FBl\u00E9e", "cremebrulee"],
  ["Creme Brulee", "cremebrulee"],
  // Full-width letters, ideographic space and full-width ampersand.
  ["\uFF26\uFF55\uFF4C\uFF4C\u3000\uFF37\uFF49\uFF44\uFF54\uFF48", "fullwidth"],
  ["Salt \uFF06 Pepper", "saltandpepper"],
  ["Glass Candy\u2122", "glasscandy"],
  ["Suzi Takes A Sound Bath\u00AE", "suzitakesasoundbath"],
  ["Lumos (TM)", "lumos"],
  ["A-OK", "aok"],
  ["No. 38", "no38"],
  ["#Zp1300", "zp1300"],
  ["Lucky #7", "lucky7"],
  ["100%", "100"],
  // No transliteration: a letter NFKD cannot decompose is dropped.
  ["Stra\u00DFe", "strae"],
  ["\u00C5NGSTR\u00D6M", "angstrom"],
  // Dotted capital I, the Kelvin sign and the "fi" ligature decompose to ASCII.
  ["\u0130stanbul", "istanbul"],
  ["\u212A2", "k2"],
  ["\uFB01re", "fire"],
  ["Tab\tand\nline", "tabandline"],
  // No letter or digit: "=" and the name without spaces, only A-Z lower-cased.
  ["\u2665", "=\u2665"],
  [" \u2665 \u2665 ", "=\u2665\u2665"],
  ["!!!", "=!!!"],
  ["\u661F", "=\u661F"],
  ["\u03A9", "=\u03A9"],
  ["\u0416", "=\u0416"],
  ["", ""],
  ["   ", ""],
];
