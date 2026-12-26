/** The text search of GET /api/polishes (#802, `lib/polish-search.ts`). No database. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { buildPolishSearchSql, searchWords } = require("../dist/lib/polish-search");

describe("buildPolishSearchSql", () => {
  it("asks for every word, each in any field, so brand and name can be typed together", () => {
    const { sql, params } = buildPolishSearchSql("opi test twilight", 2);
    assert.deepEqual(params, ["%opi%", "%test%", "%twilight%"]);
    assert.equal(sql.split(") AND (").length, 3);
    for (const param of ["$2", "$3", "$4"]) {
      for (const column of ["b.name_canonical", "s.shade_name_canonical", "s.color_name", "s.collection", "ui.notes", "tag"]) {
        assert.ok(sql.includes(`${column} ILIKE ${param}`), `${column} ${param}`);
      }
    }
    assert.ok(!sql.includes("$5"));
  });

  it("asks once for a repeated word and ignores extra spaces", () => {
    assert.deepEqual(searchWords("  red  red   kiss "), ["red", "kiss"]);
  });

  it("has no condition without words", () => {
    assert.equal(buildPolishSearchSql("", 2), null);
    assert.equal(buildPolishSearchSql("   ", 2), null);
    assert.equal(buildPolishSearchSql("' ’", 2), null);
  });

  it("treats %, _ and backslash as plain characters", () => {
    assert.deepEqual(buildPolishSearchSql("100% a_b c\\d", 2).params, ["%100\\%%", "%a\\_b%", "%c\\\\d%"]);
  });

  it("lets a curly and a straight apostrophe find each other", () => {
    assert.deepEqual(buildPolishSearchSql("bee’s", 2).params, ["%bee_s%"]);
    assert.deepEqual(buildPolishSearchSql("bee's", 2).params, ["%bee_s%"]);
  });
});
