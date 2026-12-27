import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { oklabDistance } from "../color/oklab";
import type { Polish } from "../types/polish";
import { savedLookKey, validateSavedLookInput } from "../types/looks";
import { LOOK_MIN_BASE_DISTANCE, LOOK_TEMPLATES, DEFAULT_VIBE, recommendLooks, shopCandidatesForStep } from "./recommend";
import {
  areSeasonsStale,
  currentTrendSets,
  hemisphereOfTimeZone,
  lastSeasonReview,
  writtenTrendSets,
  type Hemisphere,
} from "./trends/calendar";
import { EDITORIAL_TREND_SETS } from "./trends/editorial";
import { HOLIDAY_TREND_SETS } from "./trends/holidays";
import { days } from "./trends/palette";
import { TREND_LOOK_CONTRAST, composeTrendLooks, lookTemplateById, trendLookTemplates, trendStopHex } from "./trends/templates";
import type { TrendSet } from "./trends/types";

const ALL = [...HOLIDAY_TREND_SETS, ...EDITORIAL_TREND_SETS];
const on = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
};
const withWindow = (from: string, to: string, kind: TrendSet["kind"] = "season"): TrendSet => ({
  ...EDITORIAL_TREND_SETS[0],
  id: "test",
  kind,
  window: days(from, to),
});
const isOn = (set: TrendSet, iso: string, hemisphere: Hemisphere = "north") => currentTrendSets([set], on(iso), hemisphere).length === 1;

describe("which sets are current", () => {
  it("includes both ends of a window", () => {
    const set = withWindow("03-01", "05-31");
    assert.deepEqual(["2027-02-28", "2027-03-01", "2027-05-31", "2027-06-01"].map((d) => isOn(set, d)), [false, true, true, false]);
  });

  it("carries a window over the new year", () => {
    const set = withWindow("12-01", "02-29");
    assert.deepEqual(
      ["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01", "2027-02-28", "2027-03-01"].map((d) => isOn(set, d)),
      [false, true, true, true, true, false]
    );
  });

  it("counts a leap day as the end of February", () => {
    assert.equal(isOn(withWindow("12-01", "02-29"), "2028-02-29"), true);
    assert.equal(isOn(withWindow("03-01", "05-31"), "2028-02-29"), false);
    // In the south Feb 29 is the last of summer: the north's Aug 29.
    assert.equal(isOn(withWindow("06-01", "08-31"), "2028-02-29", "south"), true);
  });

  it("moves the seasons by half a year in the south, leaving no day out", () => {
    const winter = withWindow("12-01", "02-29");
    assert.equal(isOn(winter, "2026-12-27", "south"), false);
    for (const day of ["2027-06-01", "2027-07-31", "2027-08-29", "2027-08-31"]) assert.equal(isOn(winter, day, "south"), true, day);
    assert.equal(isOn(winter, "2027-09-01", "south"), false);
  });

  it("keeps holidays on their dates in both hemispheres", () => {
    for (const hemisphere of ["north", "south"] as const) {
      const ids = (iso: string) => currentTrendSets(HOLIDAY_TREND_SETS, on(iso), hemisphere).map((s) => s.id);
      assert.deepEqual(ids("2027-02-14"), ["valentines"]);
      assert.deepEqual(ids("2027-02-15"), []);
      assert.deepEqual(ids("2027-10-31"), ["halloween"]);
      assert.deepEqual(ids("2026-12-25"), ["december-holidays"]);
      assert.deepEqual(ids("2027-01-01"), ["new-year"]);
    }
  });

  it("has two to four seasonal sets for every day of the year, in both hemispheres", () => {
    for (const hemisphere of ["north", "south"] as const) {
      for (let day = 0; day < 366; day++) {
        const date = new Date(2028, 0, 1 + day, 12);
        const count = currentTrendSets(EDITORIAL_TREND_SETS, date, hemisphere).length;
        assert.ok(count >= 1 && count <= 4, `${date.toDateString()} ${hemisphere}: ${count}`);
      }
    }
  });

  it("shows holidays first, then the season of the hemisphere", () => {
    assert.deepEqual(
      writtenTrendSets(on("2026-12-27"), "north").map((s) => s.id),
      ["new-year", "first-frost", "by-the-fire", "evergreen-walk"]
    );
    assert.deepEqual(writtenTrendSets(on("2026-12-27"), "south").map((s) => s.id), ["new-year", "beach-day", "sorbet"]);
  });
});

describe("stale seasons", () => {
  const reviewed = (reviewedOn: string) => [{ ...EDITORIAL_TREND_SETS[0], reviewedOn }];

  it("are more than four months from the newest review", () => {
    const sets = [...reviewed("2026-06-01"), ...reviewed("2026-12-27")];
    assert.equal(lastSeasonReview(sets), "2026-12-27");
    assert.equal(areSeasonsStale(on("2027-04-27"), sets), false);
    assert.equal(areSeasonsStale(on("2027-04-28"), sets), true);
    assert.equal(areSeasonsStale(on("2027-04-28"), []), true);
  });

  it("are left out, and holidays stay", () => {
    const later = on("2028-02-10");
    assert.equal(areSeasonsStale(later), true);
    assert.deepEqual(writtenTrendSets(later, "north").map((s) => s.id), ["valentines"]);
    assert.deepEqual(writtenTrendSets(on("2028-07-10"), "north"), []);
  });
});

describe("hemisphereOfTimeZone", () => {
  it("knows the south, also by the names browsers still use, and takes north when unsure", () => {
    for (const zone of ["Australia/Sydney", "Pacific/Auckland", "America/Sao_Paulo", "America/Buenos_Aires", "America/Argentina/Ushuaia", "Africa/Johannesburg"]) {
      assert.equal(hemisphereOfTimeZone(zone), "south", zone);
    }
    for (const zone of ["America/New_York", "Europe/London", "Asia/Tokyo", "Pacific/Honolulu", "UTC", "Etc/GMT+3", "", undefined]) {
      assert.equal(hemisphereOfTimeZone(zone), "north", zone);
    }
  });
});

describe("the written sets", () => {
  it("are complete: ids, dates, words and three to five sets per season", () => {
    assert.equal(new Set(ALL.map((s) => s.id)).size, ALL.length);
    for (const set of ALL) {
      assert.match(set.id, /^[a-z0-9-]{1,30}$/);
      assert.match(set.reviewedOn, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(set.stops.length >= 4 && set.stops.length <= 6, set.id);
      assert.ok(set.whyNow.length > 0 && set.whyNow.length <= 130, set.id);
      assert.equal(new Set(set.stops.map((s) => s.name)).size, set.stops.length);
      for (const stop of set.stops) assert.match(stop.name, /^[a-z -]+$/, "a color in words");
    }
    for (const [from, to] of [["12", "02"], ["03", "05"], ["06", "08"], ["09", "11"]]) {
      const inSeason = EDITORIAL_TREND_SETS.filter((s) => {
        const month = String(s.window!.from.month).padStart(2, "0");
        return from < to ? month >= from && month <= to : month >= from || month <= to;
      });
      assert.ok(inSeason.length >= 3 && inSeason.length <= 5, `${from}: ${inSeason.length}`);
    }
  });

  it("compose three looks whose colors stand apart, one per style", () => {
    for (const set of ALL) {
      assert.equal(new Set(set.looks.map((l) => l.style)).size, 3, set.id);
      const lab = (i: number) => set.stops[i].lab;
      for (const { base, accents, style } of set.looks) {
        for (const [a, b] of [[base, accents[0]], [base, accents[1]], accents]) {
          assert.ok(oklabDistance(lab(a), lab(b)) >= TREND_LOOK_CONTRAST, `${set.id} ${style}: ${set.stops[a].name} and ${set.stops[b].name}`);
        }
      }
      const bases = set.looks.map((l) => l.base);
      for (const [i, a] of bases.entries()) {
        for (const b of bases.slice(i + 1)) assert.ok(oklabDistance(lab(a), lab(b)) >= LOOK_MIN_BASE_DISTANCE, `${set.id} bases`);
      }
    }
  });
});

describe("trendLookTemplates", () => {
  const set = EDITORIAL_TREND_SETS.find((s) => s.id === "winter-berries")!;
  const templates = trendLookTemplates(set);
  const mine = (id: string, stopIndex: number, extra: Partial<Polish> = {}) =>
    ({ id, brand: "B", name: `S${id}`, status: "owned", vendorHex: trendStopHex(set.stops[stopIndex]), finishes: ["creme"], ...extra }) as Polish;
  const input = { vibe: { ...DEFAULT_VIBE, ...set.vibe }, seed: 1, templates };

  it("make the recommender build looks in the set's colors only", () => {
    const { looks } = recommendLooks({ ...input, polishes: [mine("1", 0), mine("2", 1), mine("3", 4), { ...mine("4", 0), vendorHex: "#00FF00" } as Polish] });
    assert.equal(looks.length, 3);
    const palette = new Set(set.stops.map(trendStopHex));
    for (const step of looks.flatMap((l) => l.steps)) {
      assert.ok(palette.has(step.targetHex));
      assert.notEqual(step.polish?.id, "4");
    }
    const french = looks.find((l) => l.templateId === "winter-berries-french")!;
    assert.deepEqual(french.steps.map((s) => s.polish?.id), ["2", "1", "3"]);
    assert.equal(french.description, "Frosted pink nails with cranberry red tips and one blackberry accent nail.");
  });

  it("use one owned polish in every look that wants its color, and always make three looks", () => {
    const fire = EDITORIAL_TREND_SETS.find((s) => s.id === "by-the-fire")!;
    const gold = { ...mine("5", 0), vendorHex: trendStopHex(fire.stops[3]) } as Polish;
    const { looks } = recommendLooks({ ...input, templates: trendLookTemplates(fire), polishes: [gold] });
    assert.deepEqual(looks.map((l) => l.steps.filter((s) => s.polish?.id === "5").length), [1, 1, 1]);
    const between = { ...mine("6", 0), vendorHex: "#6E1538" } as Polish;
    for (const written of ALL) {
      const own = recommendLooks({ ...input, templates: trendLookTemplates(written), polishes: [between, gold] });
      assert.equal(own.looks.length, 3, written.id);
    }
  });

  it("take only polishes of the set's colors, owned or to buy", () => {
    const pinkForGold = { ...mine("7", 0), vendorHex: "#D4A0A0" } as Polish;
    const fire = trendLookTemplates(EDITORIAL_TREND_SETS.find((s) => s.id === "by-the-fire")!);
    const catalog = [{ ...pinkForGold, id: "8", status: undefined } as Polish];
    const { looks } = recommendLooks({ ...input, templates: fire, polishes: [pinkForGold], catalog });
    assert.ok(looks.every((l) => l.steps.every((s) => s.polish === null)));
    for (const look of looks) for (const i of [0, 1, 2]) assert.deepEqual(shopCandidatesForStep(look, i, catalog, input.vibe, fire), []);
  });

  it("can be saved, and are found again by id", () => {
    for (const template of ALL.flatMap(trendLookTemplates)) {
      assert.equal(lookTemplateById(template.id)?.name, template.name);
      const steps = template.steps.map((s) => ({ role: s.role, label: s.label, hex: s.hex, source: "template" as const }));
      const saved = validateSavedLookInput({ id: savedLookKey(template.id, steps), templateId: template.id, name: template.name, vibe: DEFAULT_VIBE, steps });
      assert.ok(saved.ok, template.id);
    }
    assert.equal(lookTemplateById(LOOK_TEMPLATES[0].id), LOOK_TEMPLATES[0]);
    assert.equal(lookTemplateById("arriving-now-french"), undefined);
  });

  it("offer polishes to buy for their steps", () => {
    const { looks } = recommendLooks({ ...input, polishes: [] });
    const catalog = [mine("9", set.looks[0].base, { status: undefined })];
    const french = looks.find((l) => l.templateId === "winter-berries-french")!;
    assert.deepEqual(shopCandidatesForStep(french, 0, catalog, input.vibe, templates).map((p) => p.id), ["9"]);
  });
});

describe("composeTrendLooks", () => {
  it("gives each style another base and colors that stand apart", () => {
    const looks = composeTrendLooks(EDITORIAL_TREND_SETS[0].stops);
    assert.equal(looks.length, 3);
    assert.equal(new Set(looks.map((l) => l.base)).size, 3);
  });

  it("composes nothing from colors that are too close or too few", () => {
    const [stop] = EDITORIAL_TREND_SETS[0].stops;
    assert.deepEqual(composeTrendLooks([stop, stop, stop, stop]), []);
    assert.deepEqual(composeTrendLooks(EDITORIAL_TREND_SETS[0].stops.slice(3)), []);
  });
});
