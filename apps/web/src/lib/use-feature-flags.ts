"use client";

import { useEffect, useState } from "react";
import { FEATURE_FLAG_NAMES, type FeatureFlagsResponse } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { getFeatureFlags, getUserFeatures } from "@/lib/api";
import { createConfigFlags } from "@/lib/config-flags";

type Flags = FeatureFlagsResponse["flags"];

const ALL_OFF = Object.fromEntries(FEATURE_FLAG_NAMES.map((name) => [name, false])) as Flags;

/**
 * How long a page waits for `GET /config/flags` before it reports `failed`, so a request that
 * never answers (a stalled phone connection) cannot keep a page waiting on `loaded`. An answer
 * that still comes after this counts.
 */
export const FEATURE_FLAGS_TIMEOUT_MS = 15000;

const config = createConfigFlags({ signedIn: getUserFeatures, signedOut: getFeatureFlags });

/** The signed-in answer for `useUserFeatures`, shared with the hooks here. */
export const askSignedInFlags = config.askSignedIn;

let inFlight: Promise<Flags> | null = null;

/**
 * Fetched once per page load and kept in memory, so flags never change once they have loaded. A
 * failure is not kept: the next page or a retry asks again.
 */
function loadFlags(): Promise<Flags> {
  if (!inFlight) {
    const request = config
      .loadFlags()
      .then((flags) => ({ ...ALL_OFF, ...flags }))
      .finally(() => {
        if (inFlight === request) inFlight = null;
      });
    inFlight = request;
  }
  return inFlight;
}

function knownFlags(): Flags | null {
  const flags = config.knownFlags();
  return flags && { ...ALL_OFF, ...flags };
}

export interface FeatureFlagsState {
  flags: Flags;
  /** True once the server has answered; every flag is off until then. */
  loaded: boolean;
  /** The request failed or timed out: the flags are unknown, not off. */
  failed: boolean;
  /** Ask again after a failure (the browser coming back online does it too). */
  retry: () => void;
}

/** Server feature flags plus whether they have loaded (Rapid Add waits for them, #527, #716). */
export function useFeatureFlagsState(): FeatureFlagsState {
  const [flags, setFlags] = useState<Flags | null>(knownFlags);
  const { tick, retry } = useOnlineRetry();
  /** The try that failed: a new one starts out as not failed. */
  const [failedTick, setFailedTick] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const fail = () => {
      if (!cancelled) setFailedTick(tick);
    };
    const timer = setTimeout(() => {
      // A retry sends a new request instead of waiting on this one.
      inFlight = null;
      fail();
    }, FEATURE_FLAGS_TIMEOUT_MS);
    loadFlags()
      .then((loaded) => {
        if (!cancelled) setFlags(loaded);
      }, fail)
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tick]);
  return { flags: flags ?? ALL_OFF, loaded: flags !== null, failed: flags === null && failedTick === tick, retry };
}

/** Server feature flags. Every flag is false until the response arrives (and when it fails). */
export function useFeatureFlags(): Flags {
  return useFeatureFlagsState().flags;
}
