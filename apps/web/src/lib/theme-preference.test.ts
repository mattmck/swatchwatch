import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getThemeState,
  parseThemePreference,
  resolveTheme,
  setThemePreference,
  subscribeTheme,
} from "./theme-preference";

describe("theme preference", () => {
  it("treats a missing or unknown saved value as system", () => {
    assert.equal(parseThemePreference(null), "system");
    assert.equal(parseThemePreference("purple"), "system");
    assert.equal(parseThemePreference("dark"), "dark");
  });

  it("follows the system only while the choice is system", () => {
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("dark", false), "dark");
  });
});

describe("theme store", () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = { window: globals.window, document: globals.document };
  let saved: Map<string, string>;
  let writes: number;
  let classChanges: boolean[];
  let system: { matches: boolean; fire?: () => void };

  beforeEach(() => {
    saved = new Map([["swatchwatch-theme", "dark"]]);
    writes = 0;
    classChanges = [];
    system = { matches: false };
    globals.window = {
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => {
          writes += 1;
          saved.set(key, value);
        },
      },
      matchMedia: () => ({
        get matches() {
          return system.matches;
        },
        addEventListener: (_: string, listener: () => void) => (system.fire = listener),
        removeEventListener: () => {},
      }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    globals.document = {
      documentElement: { classList: { toggle: (_: string, on: boolean) => classChanges.push(on) } },
    };
  });

  afterEach(() => Object.assign(globals, before));

  it("neither touches the page nor overwrites the saved choice on load", () => {
    const stop = subscribeTheme(() => {});
    assert.deepEqual(getThemeState(), { preference: "dark", resolved: "dark" });
    assert.deepEqual(classChanges, []);
    assert.equal(writes, 0);
    stop();
  });

  it("saves a new choice, applies it and tells every control", () => {
    let told = 0;
    const stops = [subscribeTheme(() => (told += 1)), subscribeTheme(() => (told += 1))];
    setThemePreference("light");
    assert.equal(saved.get("swatchwatch-theme"), "light");
    assert.deepEqual(classChanges, [false]);
    assert.equal(told, 2);
    assert.equal(getThemeState().preference, "light");
    stops.forEach((stop) => stop());
  });

  it("follows a system change while the choice is system", () => {
    const stop = subscribeTheme(() => {});
    setThemePreference("system");
    system.matches = true;
    system.fire?.();
    assert.deepEqual(getThemeState(), { preference: "system", resolved: "dark" });
    assert.deepEqual(classChanges, [false, true]);
    stop();
  });
});
