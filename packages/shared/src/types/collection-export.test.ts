import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filenameFromContentDisposition } from "./collection-export";

describe("filenameFromContentDisposition", () => {
  it("reads quoted, bare and RFC 5987 filenames", () => {
    assert.equal(
      filenameFromContentDisposition('attachment; filename="swatchwatch-collection-2026-10-17.csv"'),
      "swatchwatch-collection-2026-10-17.csv"
    );
    assert.equal(filenameFromContentDisposition("attachment; filename=export.json"), "export.json");
    assert.equal(
      filenameFromContentDisposition(`attachment; filename="fallback.csv"; filename*=UTF-8''cr%C3%A8me.csv`),
      "crème.csv"
    );
  });

  it("returns null when absent and strips path separators", () => {
    assert.equal(filenameFromContentDisposition(null), null);
    assert.equal(filenameFromContentDisposition("attachment"), null);
    assert.equal(filenameFromContentDisposition('attachment; filename="../../etc/passwd"'), ".._.._etc_passwd");
    assert.equal(filenameFromContentDisposition('attachment; filename=".."'), null);
  });

  it("prefers the RFC 5987 name, then the quoted and bare forms", () => {
    assert.equal(
      filenameFromContentDisposition(`attachment; filename="a.csv"; filename*=UTF-8''swatch%20watch.csv`),
      "swatch watch.csv",
    );
    assert.equal(filenameFromContentDisposition(`attachment; filename="my \\"list\\".csv"`), 'my "list".csv');
    assert.equal(filenameFromContentDisposition("attachment; filename=list.json"), "list.json");
  });

  it("strips path separators and rejects unusable names", () => {
    assert.equal(filenameFromContentDisposition(`attachment; filename="../../etc/passwd"`), ".._.._etc_passwd");
    assert.equal(filenameFromContentDisposition(`attachment; filename=".."`), null);
    assert.equal(filenameFromContentDisposition("attachment"), null);
    assert.equal(filenameFromContentDisposition(null), null);
  });
});
