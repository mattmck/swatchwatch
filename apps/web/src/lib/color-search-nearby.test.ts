import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LatestLoader,
  nearbyQueryKey,
  nearestColorsKey,
  nearestFilterKey,
  rankedColors,
  uniqueHexes,
  type RankedColorsInput,
} from "./color-search-nearby";

const base: RankedColorsInput = {
  hoverHex: null,
  selectedHex: "#aa0000",
  focusedTargetHex: null,
  similarMode: false,
  paletteHexes: ["#aa0000", "#00AA00", "#0000AA"],
};

describe("uniqueHexes", () => {
  it("upper-cases, drops empties and keeps first-seen order", () => {
    assert.deepEqual(uniqueHexes(["#abc123", null, "#ABC123", undefined, "#000000"]), ["#ABC123", "#000000"]);
  });
});

describe("rankedColors", () => {
  it("ranks a harmony list by the colors the page shows for it, never the hover color", () => {
    assert.deepEqual(rankedColors({ ...base, hoverHex: "#123456" }), ["#AA0000", "#00AA00", "#0000AA"]);
  });

  it("ranks by nothing while a harmony is still being moved to polishes (#1028)", () => {
    assert.equal(rankedColors({ ...base, paletteHexes: null }), null);
  });

  it("follows the hover color in Similar mode, falling back to the selection", () => {
    assert.deepEqual(rankedColors({ ...base, similarMode: true, hoverHex: "#123456" }), ["#123456"]);
    assert.deepEqual(rankedColors({ ...base, similarMode: true, paletteHexes: null }), ["#AA0000"]);
    assert.deepEqual(rankedColors({ ...base, similarMode: true, selectedHex: null }), []);
  });

  it("uses only the focused target when one is set", () => {
    assert.deepEqual(rankedColors({ ...base, focusedTargetHex: "#00aa00", hoverHex: "#123456" }), ["#00AA00"]);
  });
});

describe("nearestColorsKey", () => {
  const answers = { filter: nearestFilterKey({}), byHex: new Map([["#AA0000", null], ["#00AA00", null]]) };

  it("asks nothing for no color, and nothing twice", () => {
    assert.equal(nearestColorsKey({ hexes: [] }, answers), null);
    assert.equal(nearestColorsKey({ hexes: ["#00AA00"] }, answers), null);
  });

  it("asks again for one new color or another filter, whatever the order", () => {
    assert.ok(nearestColorsKey({ hexes: ["#00AA00", "#123456"] }, answers));
    assert.ok(nearestColorsKey({ hexes: ["#00AA00"], brand: "OPI" }, answers));
    assert.equal(
      nearestColorsKey({ hexes: ["#111111", "#222222"] }, answers),
      nearestColorsKey({ hexes: ["#222222", "#111111"] }, answers),
    );
  });
});

describe("nearbyQueryKey", () => {
  it("is null without targets and differs by brand and finish", () => {
    assert.equal(nearbyQueryKey({ nearHex: [] }), null);
    const plain = nearbyQueryKey({ nearHex: ["#AA0000"] });
    assert.notEqual(plain, nearbyQueryKey({ nearHex: ["#AA0000"], brand: "Holo Taco" }));
    assert.notEqual(plain, nearbyQueryKey({ nearHex: ["#AA0000"], finish: "holo" }));
    assert.notEqual(plain, nearbyQueryKey({ nearHex: ["#AA0000"], tone: "cool" }));
    assert.equal(plain, nearbyQueryKey({ nearHex: ["#AA0000"] }));
  });
});

/** A fake clock + timers + controllable responses. */
function harness(minIntervalMs = 300) {
  let now = 0;
  let nextTimerId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const calls: { params: string; signal: AbortSignal; resolve: (v: string) => void; reject: (e: unknown) => void }[] = [];
  const loaded: [string, string][] = [];
  const failed: string[] = [];
  const started: string[] = [];
  const loader = new LatestLoader<string, string>({
    minIntervalMs,
    now: () => now,
    setTimer: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
    load: (params, signal) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ params, signal, resolve, reject });
      }),
    onStarted: (key) => started.push(key),
    onLoaded: (key, value) => loaded.push([key, value]),
    onFailed: (key) => failed.push(key),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { loader, calls, loaded, failed, started, advance, flush, timers };
}

describe("LatestLoader", () => {
  it("starts the first request at once (leading edge)", () => {
    const h = harness();
    h.loader.request("a", "a");
    assert.equal(h.calls.length, 1);
  });

  it("starts at most one request per interval while the key keeps moving, and always fetches the last key", () => {
    const h = harness(300);
    h.loader.request("k0", "k0");
    // A drag: a new key every 16 ms for one second.
    for (let i = 1; i <= 60; i++) {
      h.advance(16);
      h.loader.request(`k${i}`, `k${i}`);
    }
    h.advance(300);
    const started = h.calls.map((c) => c.params);
    assert.ok(started.length <= 5, `expected ≤ 5 requests for a 1 s drag, got ${started.length}`);
    assert.equal(started[0], "k0");
    assert.equal(started.at(-1), "k60");
  });

  it("does not refetch a key that is already running", () => {
    const h = harness(300);
    h.loader.request("a", "a");
    h.advance(50);
    h.loader.request("b", "b"); // scheduled
    h.loader.request("a", "a"); // back to the running one: the scheduled start is dropped
    h.advance(1000);
    assert.deepEqual(h.calls.map((c) => c.params), ["a"]);
  });

  it("never lets an older answer replace a newer one, and aborts older requests once a newer one answers", async () => {
    const h = harness(0);
    h.loader.request("a", "a");
    h.loader.request("b", "b");
    h.loader.request("c", "c");
    assert.equal(h.calls[0].signal.aborted, false, "older requests run on");
    h.calls[1].resolve("rows-b");
    await h.flush();
    assert.deepEqual(h.loaded, [["b", "rows-b"]]);
    assert.equal(h.calls[0].signal.aborted, true, "older request a is aborted");
    assert.equal(h.calls[2].signal.aborted, false, "newer request c keeps running");
    h.calls[0].resolve("rows-a"); // late, stale
    h.calls[2].resolve("rows-c");
    await h.flush();
    assert.deepEqual(h.loaded, [["b", "rows-b"], ["c", "rows-c"]]);
    assert.equal(h.loader.pendingCount, 0);
  });

  it("follows a drag when every answer takes longer than the interval", async () => {
    const h = harness(300);
    // A new color every 100 ms for three seconds; each answer takes 700 ms.
    const due: { at: number; answer: () => void }[] = [];
    let seen = 0;
    const followed: number[] = [];
    for (let t = 0; t <= 3000; t += 100) {
      if (t > 0) h.advance(100);
      h.loader.request(`k${t}`, `k${t}`);
      for (; seen < h.calls.length; seen++) {
        const call = h.calls[seen];
        due.push({ at: t + 700, answer: () => call.resolve(call.params) });
      }
      while (due.length > 0 && due[0].at <= t) due.shift()!.answer();
      await h.flush();
      if (h.loaded.length > (followed.at(-1) ?? 0)) followed.push(h.loaded.length);
    }
    assert.ok(h.loaded.length >= 7, `the list moved ${h.loaded.length} times during the drag`);
    assert.deepEqual(h.loaded.map(([key]) => key), [...h.loaded.map(([key]) => key)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
    for (const { answer } of due) answer();
    h.advance(300);
    h.calls.at(-1)!.resolve("last");
    await h.flush();
    assert.equal(h.loaded.at(-1)![0], "k3000");
  });

  it("keeps a newer failure when an older request answers after it, until its own retry (#1040)", async () => {
    const h = harness(0);
    h.loader.request("a", "a"); // slow, and it would succeed
    h.loader.request("b", "b"); // fails at once
    h.calls[1].reject(new Error("500"));
    await h.flush();
    assert.deepEqual(h.failed, ["b"]);
    h.calls[0].resolve("rows-a");
    await h.flush();
    assert.equal(h.calls[0].signal.aborted, true);
    assert.deepEqual(h.loaded, [], "nothing replaces the failure");
    h.loader.request("b", "b");
    h.calls[2].resolve("rows-b");
    await h.flush();
    assert.deepEqual(h.loaded, [["b", "rows-b"]]);
  });

  it("does not report the late failure of an older request", async () => {
    const h = harness(0);
    h.loader.request("a", "a");
    h.loader.request("b", "b");
    h.calls[0].reject(new Error("500"));
    await h.flush();
    assert.deepEqual(h.failed, []);
    assert.equal(h.loader.pendingCount, 1, "b goes on");
    h.calls[1].resolve("rows-b");
    await h.flush();
    assert.deepEqual(h.loaded, [["b", "rows-b"]]);
  });

  it("applies intermediate responses during a drag so the rows keep following the color", async () => {
    const h = harness(300);
    h.loader.request("k0", "k0");
    h.advance(100);
    h.loader.request("k1", "k1");
    h.calls[0].resolve("rows-k0");
    await h.flush();
    assert.deepEqual(h.loaded.map(([key]) => key), ["k0"]);
    h.advance(200); // k1 starts on the trailing edge
    h.calls[1].resolve("rows-k1");
    await h.flush();
    assert.deepEqual(h.loaded.map(([key]) => key), ["k0", "k1"]);
  });

  it("reports a failure for the latest key and allows a retry of it", async () => {
    const h = harness(0);
    h.loader.request("a", "a");
    h.calls[0].reject(new Error("500"));
    await h.flush();
    assert.deepEqual(h.failed, ["a"]);
    h.loader.request("a", "a");
    assert.equal(h.calls.length, 2);
    assert.deepEqual(h.started, ["a", "a"], "the caller hears of the retry");
  });

  it("cancels everything on null and on dispose", () => {
    const h = harness(300);
    h.loader.request("a", "a");
    h.loader.request("b", "b");
    h.loader.request(null, "");
    assert.equal(h.calls[0].signal.aborted, true);
    assert.equal(h.timers.size, 0);
    h.advance(1000);
    assert.equal(h.calls.length, 1);

    const d = harness(300);
    d.loader.request("a", "a");
    d.loader.request("b", "b");
    d.loader.dispose();
    assert.equal(d.calls[0].signal.aborted, true);
    assert.equal(d.timers.size, 0);
    d.loader.request("c", "c");
    assert.equal(d.calls.length, 1);
  });
});
