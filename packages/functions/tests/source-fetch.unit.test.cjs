/**
 * Unit tests for lib/source-fetch: which store URLs are downloaded, redirects, the deadline over
 * the body, and the capped body readers (also through a connector).
 */
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { fetch: undiciFetch } = require("undici");

const {
  assertSourceUrlAllowed,
  createPublicLookup,
  createSourceFetchDispatcher,
  fetchSourceUrl,
  fetchStoreFeed,
  isPublicAddress,
  readResponseCapped,
  readTextCapped,
  SOURCE_FEED_MAX_BYTES,
  SOURCE_FETCH_MAX_REDIRECTS,
  SourceUrlRefusedError,
  sourceFetchTransport,
} = require("../dist/lib/source-fetch");
const { MakeupApiConnector } = require("../dist/lib/connectors/makeup-api");
const { OpenBeautyFactsConnector } = require("../dist/lib/connectors/open-beauty-facts");

const OPTIONS = { timeoutMs: 5000, label: "Test download" };
const readBody = (response) => readTextCapped(response, 1024);

describe("lib/source-fetch — allowed URLs", () => {
  it("accepts http(s) URLs on the default port", () => {
    for (const url of ["https://cdn.shop.example/a.png?v=1", "http://shop.example:80/a.png", "https://8.8.8.8/a.png"]) {
      assert.ok(assertSourceUrlAllowed(url));
    }
  });

  it("refuses other schemes, credentials, ports and invalid URLs", () => {
    for (const url of [
      "ftp://shop.example/a.png",
      "file:///a.png",
      "https://user:pass@shop.example/a.png",
      "https://shop.example:8443/a.png",
      "nope",
    ]) {
      assert.throws(() => assertSourceUrlAllowed(url), SourceUrlRefusedError, url);
    }
  });

  it("refuses IP literals that are not public, in every notation", () => {
    for (const host of [
      "127.0.0.1",
      "2130706433",
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "169.254.1.1",
      "172.31.0.1",
      "192.168.1.1",
      "224.0.0.1",
      "255.255.255.255",
      "[::]",
      "[::1]",
      "[fe80::1]",
      "[fd00::1]",
      "[ff02::1]",
      "[::ffff:10.0.0.1]",
      "[::ffff:7f00:1]",
    ]) {
      assert.throws(() => assertSourceUrlAllowed(`http://${host}/a.png`), SourceUrlRefusedError, host);
    }
  });

  it("classifies resolved addresses", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(ip), true, ip);
    for (const ip of ["fe80::1%en0", "::ffff:192.168.0.1", "64:ff9b::a00:1", "not-an-ip"]) {
      assert.equal(isPublicAddress(ip), false, ip);
    }
  });
});

describe("lib/source-fetch — resolved addresses", () => {
  const resolveTo = (addresses) => (_hostname, options, callback) =>
    options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  const run = (addresses, options) =>
    new Promise((resolve) => {
      createPublicLookup(resolveTo(addresses))("shop.example", options, (error, address) => resolve({ error, address }));
    });

  it("passes public addresses through, single or all", async () => {
    const addresses = [{ address: "93.184.216.34", family: 4 }];
    assert.deepEqual(await run(addresses, { all: true }), { error: null, address: addresses });
    assert.deepEqual(await run(addresses, {}), { error: null, address: "93.184.216.34" });
  });

  it("fails when any address is not public", async () => {
    const mixed = [{ address: "93.184.216.34", family: 4 }, { address: "fd00::1", family: 6 }];
    assert.ok((await run(mixed, { all: true })).error instanceof SourceUrlRefusedError);
    assert.ok((await run([{ address: "10.0.0.5", family: 4 }], {})).error instanceof SourceUrlRefusedError);
  });

  it("is applied when the connection is made, and the refusal is not wrapped", async () => {
    // Listening on the resolved address: a request that got through would be answered.
    let requests = 0;
    const server = http.createServer((_req, res) => {
      requests += 1;
      res.end("ok");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const dispatcher = createSourceFetchDispatcher(resolveTo([{ address: "127.0.0.1", family: 4 }]));
    const fetchImpl = (url, init) =>
      undiciFetch(url.replace("shop.example", `shop.example:${server.address().port}`), { ...init, dispatcher });
    try {
      await assert.rejects(
        fetchSourceUrl("http://shop.example/a.png", { ...OPTIONS, fetchImpl }, readBody),
        (error) => error instanceof SourceUrlRefusedError && /shop\.example does not resolve/.test(error.message)
      );
      assert.equal(requests, 0);
    } finally {
      await dispatcher.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("lib/source-fetch — redirects", () => {
  const redirect = (location) => new Response(null, { status: 302, headers: { location } });

  it("follows a few redirects, relative ones included", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      assert.equal(init.redirect, "manual");
      seen.push(url);
      if (seen.length === 1) return redirect("/b.png");
      if (seen.length === 2) return redirect("https://cdn.example/c.png");
      return new Response("done");
    };
    assert.equal(await fetchSourceUrl("https://shop.example/a.png", { ...OPTIONS, fetchImpl }, readBody), "done");
    assert.deepEqual(seen, ["https://shop.example/a.png", "https://shop.example/b.png", "https://cdn.example/c.png"]);
  });

  it("checks each hop and does not request a refused one", async () => {
    for (const location of ["http://192.168.0.1/a.png", "http://[::1]/a.png", "file:///a.png", "https://shop.example:81/"]) {
      let requests = 0;
      const fetchImpl = async () => {
        requests += 1;
        return redirect(location);
      };
      await assert.rejects(fetchSourceUrl("https://shop.example/a.png", { ...OPTIONS, fetchImpl }, readBody), SourceUrlRefusedError);
      assert.equal(requests, 1, location);
    }
  });

  it("stops after the redirect limit", async () => {
    let requests = 0;
    const fetchImpl = async () => {
      requests += 1;
      return redirect(`/hop-${requests}`);
    };
    await assert.rejects(fetchSourceUrl("https://shop.example/", { ...OPTIONS, fetchImpl }, readBody), /redirects more than/);
    assert.equal(requests, SOURCE_FETCH_MAX_REDIRECTS + 1);
  });
});

describe("lib/source-fetch — redirects of a feed or catalog request", () => {
  const original = { fetch: global.fetch, transport: sourceFetchTransport.fetch };
  afterEach(() => {
    global.fetch = original.fetch;
    sourceFetchTransport.fetch = original.transport;
  });
  const redirect = (location) => new Response(null, { status: 302, headers: { location } });
  /** The first request goes to `global.fetch`, every redirect through the address-checked transport. */
  function serve(first, ...rest) {
    const calls = [];
    const answer = (via, queue) => async (url, init) => {
      calls.push({ via, url, authorization: new Headers(init.headers).get("authorization"), redirect: init.redirect });
      return queue.shift();
    };
    global.fetch = answer("plain", [first]);
    sourceFetchTransport.fetch = answer("checked", rest);
    return calls;
  }
  const init = { method: "GET", headers: { Accept: "text/csv", Authorization: "Basic abc" } };

  it("follows a store's own redirect and keeps the credentials on one origin only", async () => {
    const calls = serve(redirect("/new.csv"), redirect("https://cdn.example/new.csv"), new Response("ok"));
    const response = await fetchStoreFeed("https://shop.example/feed.csv", init);
    assert.equal(await response.text(), "ok");
    assert.deepEqual(calls, [
      { via: "plain", url: "https://shop.example/feed.csv", authorization: "Basic abc", redirect: "manual" },
      { via: "checked", url: "https://shop.example/new.csv", authorization: "Basic abc", redirect: "manual" },
      { via: "checked", url: "https://cdn.example/new.csv", authorization: null, redirect: "manual" },
    ]);
  });

  it("refuses a redirect to a non-public address, another scheme or port, or off https", async () => {
    for (const target of ["https://10.0.0.1/", "https://[::1]/", "file:///a", "https://shop.example:8443/", "http://shop.example/feed.csv"]) {
      const calls = serve(redirect(target), new Response("no"));
      await assert.rejects(fetchStoreFeed("https://shop.example/feed.csv", init), SourceUrlRefusedError, target);
      assert.equal(calls.length, 1, `${target} is never requested`);
    }
  });

  it("stops after the allowed number of redirects", async () => {
    const hops = Array.from({ length: SOURCE_FETCH_MAX_REDIRECTS + 1 }, (_, i) => redirect(`/${i}`));
    const calls = serve(...hops);
    await assert.rejects(fetchStoreFeed("https://shop.example/feed.csv", init), /redirects more than/);
    assert.equal(calls.length, SOURCE_FETCH_MAX_REDIRECTS + 1);
  });
});

describe("lib/source-fetch — deadline and size", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("aborts a body that is still arriving at the deadline", async () => {
    let closed;
    const connectionClosed = new Promise((resolve) => (closed = resolve));
    const server = http.createServer((_req, res) => {
      res.on("close", closed);
      res.writeHead(200, { "Content-Type": "image/png" });
      res.write("first bytes");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const fetchImpl = (_url, init) => undiciFetch(`http://127.0.0.1:${server.address().port}/`, init);
    try {
      await assert.rejects(
        fetchSourceUrl("https://shop.example/a.png", { timeoutMs: 200, label: "Test download", fetchImpl }, readBody),
        /Test download timed out/
      );
      await connectionClosed;
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses a declared or streamed body over the cap", async () => {
    await assert.rejects(
      readResponseCapped(new Response("x", { headers: { "content-length": "2048" } }), 1024),
      /too large to download/
    );
    let cancelled = false;
    const endless = new ReadableStream({
      pull: (controller) => controller.enqueue(new Uint8Array(512)),
      cancel: () => {
        cancelled = true;
      },
    });
    await assert.rejects(readTextCapped(new Response(endless), 1024), /too large to download/);
    assert.equal(cancelled, true);
  });

  it("reads text like Response.text(), also from a stand-in without a stream", async () => {
    assert.equal(await readTextCapped(new Response("\uFEFFcrème ☃"), 1024), "crème ☃");
    assert.equal(await readTextCapped(new Response(null), 1024), "");
    assert.equal(await readTextCapped({ text: async () => "crème" }, 1024), "crème");
    await assert.rejects(readTextCapped({ text: async () => "x".repeat(2000) }, 1024), /too large to download/);
  });

  it("caps connector downloads", async () => {
    global.fetch = async () =>
      new Response("[]", { status: 200, headers: { "content-length": String(SOURCE_FEED_MAX_BYTES + 1) } });
    const options = { searchTerm: "nail polish", page: 1, pageSize: 10, recentDays: 0, maxRecords: 10 };
    for (const Connector of [MakeupApiConnector, OpenBeautyFactsConnector]) {
      await assert.rejects(new Connector().pullProducts(options), /too large to download/, Connector.name);
    }
  });
});
