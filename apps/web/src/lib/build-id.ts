/**
 * Which build of the web app this is (#638): the short commit SHA and build date, for example
 * "abc1234 (2026-12-25)". It goes in the feedback email and at the bottom of the account menu, so
 * a tester's report can be tied to a deploy.
 *
 * `deploy.yml` sets `NEXT_PUBLIC_BUILD_ID`; any other build is "dev".
 */
export const LOCAL_BUILD_ID = "dev";

/** The value on one line, or "dev" when it is unset or blank. */
export function parseBuildId(raw: string | null | undefined): string {
  return raw?.replace(/\s+/g, " ").trim() || LOCAL_BUILD_ID;
}

// A literal `process.env.NEXT_PUBLIC_*` read so Next inlines it into the static export at build time.
export const BUILD_ID = parseBuildId(process.env.NEXT_PUBLIC_BUILD_ID);
