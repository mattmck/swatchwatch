import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { allUserFeatures, type FeatureFlagsResponse } from "swatchwatch-shared";
import { SHARE_ANSWER_MS, createConfigFlags } from "./config-flags";

const FLAGS = { shareableWishlist: true, shareableLooks: false, bottleCapture: true };
const ANSWER: FeatureFlagsResponse = { flags: FLAGS, features: allUserFeatures(true) };

function setUp(signedInAnswer: () => Promise<FeatureFlagsResponse> = async () => ANSWER) {
  const signedIn = mock.fn(signedInAnswer);
  const signedOut = mock.fn(async () => ANSWER);
  return { signedIn, signedOut, ...createConfigFlags({ signedIn, signedOut }) };
}

afterEach(() => mock.timers.reset());

describe("createConfigFlags", () => {
  it("answers the features and the server flags with one request, whichever is asked first", async () => {
    for (const flagsFirst of [true, false]) {
      const config = setUp();
      const flags = flagsFirst ? config.loadFlags() : null;
      const features = config.askSignedIn({ interactive: false });
      assert.deepEqual(await (flags ?? config.loadFlags()), FLAGS);
      assert.equal((await features).features.looks, true);
      assert.equal(config.signedIn.mock.callCount(), 1);
      assert.equal(config.signedOut.mock.callCount(), 0);
    }
  });

  it("keeps the server flags of any answer, and never changes them", async () => {
    let flags: FeatureFlagsResponse["flags"] = FLAGS;
    const config = setUp(async () => ({ ...ANSWER, flags }));
    assert.equal(config.knownFlags(), null);
    await config.askSignedIn({ interactive: false });
    flags = { ...FLAGS, bottleCapture: false };
    await config.askSignedIn({ interactive: false });
    assert.deepEqual(config.knownFlags(), FLAGS);
    assert.deepEqual(await config.loadFlags(), FLAGS);
    assert.equal(config.signedIn.mock.callCount(), 2);
  });

  it("without a usable session the server flags are asked for signed out", async () => {
    const config = setUp(() => Promise.reject(new Error("No access token")));
    assert.deepEqual(await config.loadFlags(), FLAGS);
    assert.equal(config.signedOut.mock.callCount(), 1);
  });

  it("fails when both requests fail, and asks again after that", async () => {
    let offline = true;
    const answer = async () => {
      if (offline) throw new Error("offline");
      return ANSWER;
    };
    const config = createConfigFlags({ signedIn: answer, signedOut: answer });
    await assert.rejects(config.loadFlags(), /offline/);
    offline = false;
    assert.deepEqual(await config.loadFlags(), FLAGS);
  });

  it("a person's own request is always a new one", async () => {
    const config = setUp();
    const first = config.askSignedIn({ interactive: false });
    const asked = config.askSignedIn({ interactive: true });
    await Promise.all([first, asked]);
    assert.deepEqual(config.signedIn.mock.calls.map((call) => call.arguments), [[{ interactive: false }], [{ interactive: true }]]);
  });

  it("a retry does not wait for a request that never answers", () => {
    mock.timers.enable({ apis: ["Date"] });
    const config = setUp(() => new Promise(() => {}));
    void config.loadFlags();
    mock.timers.tick(SHARE_ANSWER_MS - 1);
    void config.loadFlags();
    assert.equal(config.signedIn.mock.callCount(), 1);
    mock.timers.tick(1);
    void config.loadFlags();
    assert.equal(config.signedIn.mock.callCount(), 2);
  });
});
