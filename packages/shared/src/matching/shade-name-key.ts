/**
 * The catalog's one name key: two shade names of a brand are the same name when their keys are
 * equal. Ingestion looks shades up by it (#552), so `You're A Doll` / `You’re A Doll`, a trailing
 * `!`, `&` versus `and`, and `E=mc^2` versus `E = mc²` are one name.
 *
 * Postgres computes the same key as `shade_name_key(text)` and stores it in the generated column
 * `shade.name_key` (migration 20261224053903000_shade-name-key). The two implementations must
 * agree: change them together, add the case to `SHADE_NAME_KEY_EXAMPLES` (asserted here and run
 * through the SQL function by `packages/functions/tests/shade-name-key.e2e.test.cjs`), and ship a
 * migration that redefines the function and rewrites the column (a generated column is not
 * recomputed when its function changes).
 *
 * Pure TypeScript with no Node or DOM APIs, so it runs on Hermes (no lookbehind, no Unicode
 * property escapes: every character class below is an explicit list, the same one the SQL uses).
 */

const ASCII_UPPER = /[A-Z]/g;

/** Lower-cases `A-Z` only, exactly like the SQL `translate()` (no locale rules). */
function asciiLower(text: string): string {
  return text.replace(ASCII_UPPER, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

/** Dropped before anything else: NFKD would spell `™` out as "TM". U+0001 is the key's own marker. */
const DROPPED = /[®™©℠\u0001]/g;
/** Combining marks (what NFKD splits off an accented letter). */
const MARKS = /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]+/g;
/** Spaces, line breaks and zero-width characters. */
const SPACE_CLASS =
  " \\t\\n\\r\\u000B\\u000C\\u0085\\u00A0\\u1680\\u2000-\\u200D\\u2028\\u2029\\u202F\\u205F\\u2060\\u3000\\uFEFF";
const SPACES = new RegExp(`[${SPACE_CLASS}]+`, "g");
/**
 * Punctuation that never tells two names apart: ASCII `! " ' ( ) , . / : ; ? \` _ = & { } | ~ [ ] \ ^ -`
 * and the typographic quotes, primes, dashes, bullets and inverted marks. Not in the list, so
 * they do tell names apart: `# $ % * + < > @` and every other symbol.
 */
const PUNCTUATION_CLASS =
  "!\"'(),./:;?`_=&{}|~\\[\\]\\\\\\^\\-\\u00A1\\u00AB\\u00B7\\u00BB\\u00BF\\u2010-\\u2015\\u2018-\\u201F\\u2022\\u2032\\u2033\\u2039\\u203A";
/** Anything that is not an ASCII letter or digit, a space or ignorable punctuation. */
const NOT_PLAIN = new RegExp(`[^a-z0-9${SPACE_CLASS}${PUNCTUATION_CLASS}]`);
const ASCII_LETTER = /[a-z]/;
/** `.` `/` `,` `:` `-` between two digits is part of the number: `1.5` is not `15`. */
const DIGIT_SEPARATOR = /([0-9])([./,:-])(?=[0-9])/g;
const STRIP = /\u0001([./,:-])|[^a-z0-9\u0001]+/g;

/** Steps 1–3 of the key: marks dropped, NFKD, `A-Z` lower-cased. */
function normalized(name: string): string {
  return asciiLower((name ?? "").replace(DROPPED, "").normalize("NFKD"));
}

/**
 * The name key, in this order (the SQL function runs the same steps):
 * 1. `® ™ © ℠` dropped (before NFKD, which would spell `™` out as "TM");
 * 2. NFKD (accents become separate marks, `²` becomes `2`, full-width forms become ASCII);
 * 3. `A-Z` lower-cased;
 * 4. a name that is only spaces (any kind) has the key `""`, which no lookup matches on;
 * 5. with the combining marks dropped, a name made only of ASCII letters and digits, spaces and
 *    ignorable punctuation, with at least one letter, is a *plain* name: `&` → ` and `, a `.` `/`
 *    `,` `:` `-` between two digits kept, everything else that is not `a-z0-9` removed
 *    (`Sip Back & Relax` → `sipbackandrelax`, `Version 1.5` → `version1.5`);
 * 6. any other name keeps all of its characters: `=` followed by the step-3 text without its
 *    spaces. That is a name with a letter outside ASCII (`桜 01`, `Чёрный Holo`, `Æther`), a
 *    symbol that carries meaning (`I ♥ You`, `Unicorn 🦄`, `C++`, `C#`, `100%`) or no letter at
 *    all (`<3`, `20/20`, `1.5`, `♥`). Dropping those characters would leave `01`, `holo`, `c` or
 *    `3`, and two different polishes would share a key.
 *
 * A plain name's key equals `normalizeMatchText(name)`, the bottle text matcher's comparison
 * key, except for the kept digit separators and a spelled-out `(TM)`, `(R)` or `(C)`.
 */
export function shadeNameKey(name: string): string {
  const text = normalized(name);
  const bare = text.replace(SPACES, "");
  if (bare === "") return "";
  const plain = text.replace(MARKS, "");
  if (NOT_PLAIN.test(plain) || !ASCII_LETTER.test(plain)) return `=${bare}`;
  return plain.replace(/&/g, " and ").replace(DIGIT_SEPARATOR, "$1\u0001$2").replace(STRIP, "$1");
}

const APOSTROPHES = /['`\u2018\u2019\u201B\u2032]/g;

/**
 * The words of a name, for the stricter comparison of the name-duplicates merge job: two names
 * with one key may be adopted onto one shade by ingestion, but two existing shades are merged
 * only when their words are equal too. Case, accents, apostrophes, punctuation, the kind of
 * space and `&` / `and` do not matter; where the words break does: `Day Dream` and `Daydream`
 * share a key but not their words, `Yes` and `Yes!` share both.
 */
export function shadeNameWords(name: string): string {
  return normalized(name)
    .replace(MARKS, "")
    .replace(APOSTROPHES, "")
    .replace(/&/g, " and ")
    .replace(DIGIT_SEPARATOR, "$1\u0001$2")
    .replace(STRIP, (_match, separator: string | undefined) => separator ?? " ")
    .trim();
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
  ["A-OK", "aok"],
  ["No. 38", "no38"],
  ["\u00C5NGSTR\u00D6M", "angstrom"],
  // Dotted capital I, the Kelvin sign and the "fi" ligature decompose to ASCII.
  ["\u0130stanbul", "istanbul"],
  ["\u212A2", "k2"],
  ["\uFB01re", "fire"],
  ["Tab\tand\nline", "tabandline"],
  // Spacing and plain punctuation never matter (the merge job compares words as well).
  ["Day Dream", "daydream"],
  ["Daydream", "daydream"],
  ["Yes", "yes"],
  ["Yes!", "yes"],
  ["Yes?", "yes"],
  // A spelled-out mark is part of the name: only the symbols are dropped.
  ["Mega", "mega"],
  ["Mega (C)", "megac"],
  ["Mega (R)", "megar"],
  ["Mega (TM)", "megatm"],
  ["Mega (S)", "megas"],
  // A separator between two digits is part of the number.
  ["Version 1.5", "version1.5"],
  ["Version 15", "version15"],
  ["Studio 20/20", "studio20/20"],
  ["Route 66-67", "route66-67"],
  ["No. 5", "no5"],
  // No ASCII letter: every character is kept.
  ["1.5", "=1.5"],
  ["15", "=15"],
  ["20/20", "=20/20"],
  ["2020", "=2020"],
  ["3", "=3"],
  ["<3", "=<3"],
  ["</3", "=</3"],
  [":3", "=:3"],
  ["#3", "=#3"],
  ["\u2665", "=\u2665"],
  [" \u2665 \u2665 ", "=\u2665\u2665"],
  ["!!!", "=!!!"],
  ["\u661F", "=\u661F"],
  ["\u03A9", "=\u03A9"],
  ["\u0416", "=\u0416"],
  // A letter outside ASCII: every character is kept (NFKD form, only A-Z lower-cased).
  ["\u685C 01", "=\u685C01"],
  ["\u6885 01", "=\u688501"],
  ["\u041A\u0440\u0430\u0441\u043D\u044B\u0439 5", "=\u041A\u0440\u0430\u0441\u043D\u044B\u0438\u03065"],
  ["\u0421\u0438\u043D\u0438\u0439 5", "=\u0421\u0438\u043D\u0438\u0438\u03065"],
  ["\u0427\u0451\u0440\u043D\u044B\u0439 Holo", "=\u0427\u0435\u0308\u0440\u043D\u044B\u0438\u0306holo"],
  ["\u0411\u0435\u043B\u044B\u0439 Holo", "=\u0411\u0435\u043B\u044B\u0438\u0306holo"],
  ["\u3055\u304F\u3089 Pink", "=\u3055\u304F\u3089pink"],
  ["Pink", "pink"],
  ["\u00C6ther", "=\u00C6ther"],
  ["ther", "ther"],
  ["Stra\u00DFe", "=stra\u00DFe"],
  // A symbol that carries meaning: every character is kept.
  ["I \u2665 You", "=i\u2665you"],
  ["I You", "iyou"],
  ["Unicorn \u{1F984}", "=unicorn\u{1F984}"],
  ["Unicorn", "unicorn"],
  ["C++", "=c++"],
  ["C#", "=c#"],
  ["C", "c"],
  ["#Zp1300", "=#zp1300"],
  ["Lucky #7", "=lucky#7"],
  ["Lucky 7", "lucky7"],
  ["100%", "=100%"],
  // Blank, whatever the kind of space.
  ["", ""],
  ["   ", ""],
  ["\u00A0", ""],
  ["\u3000", ""],
  ["\u00A0 \u3000\u200B", ""],
];

/**
 * Pairs of names and whether they are one name (`true`: equal keys). The review of #552 found
 * every `false` pair sharing a key under the first version of the function.
 */
export const SHADE_NAME_KEY_PAIRS: ReadonlyArray<readonly [a: string, b: string, same: boolean]> = [
  ["You're A Doll", "You\u2019re A Doll", true],
  ["After Midnight!", "After Midnight", true],
  ["Sip Back & Relax", "Sip Back And Relax", true],
  ["E=mc^2", "E = mc\u00B2", true],
  ["CURTAIN  CALL", "Curtain Call", true],
  ["Day Dream", "Daydream", true],
  ["Yes", "Yes!", true],
  ["Yes!", "Yes?", true],
  ["\u685C 01", "\u6885 01", false],
  ["\u041A\u0440\u0430\u0441\u043D\u044B\u0439 5", "\u0421\u0438\u043D\u0438\u0439 5", false],
  ["\u0427\u0451\u0440\u043D\u044B\u0439 Holo", "\u0411\u0435\u043B\u044B\u0439 Holo", false],
  ["\u3055\u304F\u3089 Pink", "Pink", false],
  ["<3", "</3", false],
  ["<3", ":3", false],
  ["<3", "#3", false],
  ["<3", "3", false],
  [":3", "#3", false],
  ["#3", "3", false],
  ["Mega (C)", "Mega (R)", false],
  ["Mega (C)", "Mega (TM)", false],
  ["Mega (C)", "Mega", false],
  ["Mega (R)", "Mega", false],
  ["Mega (TM)", "Mega", false],
  ["Mega (S)", "Mega", false],
  ["I \u2665 You", "I You", false],
  ["Unicorn \u{1F984}", "Unicorn", false],
  ["C++", "C#", false],
  ["C++", "C", false],
  ["C#", "C", false],
  ["20/20", "2020", false],
  ["1.5", "15", false],
  ["Version 1.5", "Version 15", false],
  ["\u00C6ther", "ther", false],
  ["Curtain Call", "Curtain Calls", false],
  ["\u2665", "\u2661", false],
  ["!!!", "???", false],
];
