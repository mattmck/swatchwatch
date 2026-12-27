import type { FeatureFlagsResponse } from "swatchwatch-shared";

type Flags = FeatureFlagsResponse["flags"];

/** An answer that takes longer is not waited for by someone new: they may be trying again. */
export const SHARE_ANSWER_MS = 10_000;

/**
 * `GET /config/flags`, asked once for everyone on the page: the signed-in answer has both the server
 * flags (`useFeatureFlags`) and the person's features (`useUserFeatures`), so whichever hook asks
 * first, the other one uses the same request. In `lib/use-feature-flags.ts` with the real requests.
 */
export function createConfigFlags(requests: {
  signedIn: (options: { interactive: boolean }) => Promise<FeatureFlagsResponse>;
  /** Needs no session, but knows only the server flags. */
  signedOut: () => Promise<FeatureFlagsResponse>;
}) {
  let running: { answer: Promise<FeatureFlagsResponse>; startedAt: number } | null = null;
  let flags: Flags | null = null;

  /** The signed-in answer. `interactive` means that a person asked, so it is always a new request. */
  function askSignedIn({ interactive }: { interactive: boolean }): Promise<FeatureFlagsResponse> {
    if (!interactive && running && Date.now() - running.startedAt < SHARE_ANSWER_MS) return running.answer;
    const answer = requests.signedIn({ interactive });
    const mine = { answer, startedAt: Date.now() };
    running = mine;
    const done = () => {
      if (running === mine) running = null;
    };
    answer.then((response) => {
      if (response.flags) flags ??= response.flags;
      done();
    }, done);
    return answer;
  }

  return {
    askSignedIn,
    /** The server flags once known: they never change while the page is open. */
    knownFlags: () => flags,
    /** The server flags; without a usable session or answer, asked for signed out. */
    async loadFlags(): Promise<Flags> {
      if (flags) return flags;
      const shared = await askSignedIn({ interactive: false }).catch(() => null);
      if (flags) return flags;
      const response = shared?.flags ? shared : await requests.signedOut();
      return (flags ??= response.flags);
    },
  };
}
