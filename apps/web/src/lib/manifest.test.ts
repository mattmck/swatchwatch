import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PRECACHE_ROUTES } from "../../scripts/sw-precache.mjs";

// npm runs the tests from apps/web.
const manifest = JSON.parse(readFileSync(join(process.cwd(), "public", "manifest.json"), "utf8")) as {
  id: string;
  start_url: string;
  scope: string;
  shortcuts: { url: string }[];
};

describe("web app manifest", () => {
  it("starts in the app, on the exported page (trailing slash)", () => {
    assert.equal(manifest.start_url, "/dashboard/");
  });

  it("keeps the id installs made before start_url moved got from the old start_url", () => {
    assert.equal(manifest.id, "/");
  });

  it("covers the whole site: the default scope would be /dashboard/ only", () => {
    assert.equal(manifest.scope, "/");
  });

  it("opens offline: the start page, the shortcuts and the old start page are precached", () => {
    for (const url of [manifest.start_url, "/", ...manifest.shortcuts.map((s) => s.url)]) {
      assert.ok(PRECACHE_ROUTES.includes(url), url);
    }
  });
});
