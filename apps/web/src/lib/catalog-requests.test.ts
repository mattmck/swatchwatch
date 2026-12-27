/** The two catalog requests nobody asked for (#1008): suggestions while typing, and the offer on a polish's page. */
import { afterEach, it } from "node:test";
import assert from "node:assert/strict";
import { answerCatalogMatch, getCatalogMatch, suggestCatalogPolishes } from "./api";
import { setAccessToken, setAccessTokenProvider } from "./auth-token";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setAccessTokenProvider(null);
  setAccessToken(null);
});

/** Answers each request with the next of `answers`; returns what was sent and how a token was asked for. */
function api(...answers: unknown[]) {
  const sent: URL[] = [];
  const interactive: (boolean | undefined)[] = [];
  setAccessTokenProvider(async (options) => {
    interactive.push(options?.interactive);
    return "token";
  });
  globalThis.fetch = async (url) => {
    sent.push(new URL(String(url)));
    return Response.json(answers.shift());
  };
  return { sent, interactive };
}
const signal = new AbortController().signal;

it("suggestions ask for the shared catalog only, and take its total as it is", async () => {
  const row = { id: "12", brand: "OPI", name: "Big Apple Red" };
  const { sent } = api({ polishes: [row], total: 41, page: 1, pageSize: 6 });
  const found = await suggestCatalogPolishes({ brand: "opi", name: "big" }, signal);
  assert.deepEqual([found.total, found.similar, found.suggestions[0].polish], [41, false, row]);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].searchParams.get("scope"), sent[0].searchParams.get("search")], ["catalog", "opi big"]);
});

it("only a catalog without any match is asked for close spellings", async () => {
  const { sent } = api({ polishes: [], total: 0 }, { results: [{ shadeId: "12", brand: "OPI", name: "Big Apple Red" }] });
  const found = await suggestCatalogPolishes({ brand: "opi", name: "big aple" }, signal);
  assert.deepEqual([found.total, found.similar, found.suggestions[0].id], [1, true, "12"]);
  assert.ok(sent[1].pathname.endsWith("/catalog/search"));
});

it("neither background request can send someone to the sign-in; an answer to the offer can", async () => {
  const { interactive } = api({ polishes: [{ id: "1" }], total: 1 }, { offer: null }, { answer: "decline", shadeId: "9" });
  await suggestCatalogPolishes({ brand: "", name: "red" }, signal);
  await getCatalogMatch("9");
  assert.ok(interactive.length > 0 && interactive.every((value) => value === false), String(interactive));
  interactive.length = 0;
  await answerCatalogMatch("9", { answer: "decline", catalogShadeId: "12" });
  assert.ok(!interactive.includes(false));
});
