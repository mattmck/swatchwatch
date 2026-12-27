import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { FeatureFlagsResponse } from "swatchwatch-shared";
import { withCors } from "../lib/http";
import { listPublicFeatureFlags } from "../lib/feature-flags";
import { resolveAiReplayMode } from "../lib/ai-replay";
import { featuresForRequest } from "../lib/user-features";

/**
 * Works signed out: public flags only (never the internal ones or env var names), and the
 * user-facing features (#969) answered for the caller, so the response is never cached.
 * `aiReplayMode` is added only when a local host runs the AI record/replay harness (always off when
 * hosted in Azure).
 */
async function getFeatureFlags(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const aiReplayMode = resolveAiReplayMode();
  const { features, unavailable } = await featuresForRequest(request, context);
  const body: FeatureFlagsResponse = {
    flags: listPublicFeatureFlags(),
    features,
    ...(unavailable ? { featuresUnavailable: true as const } : {}),
    ...(aiReplayMode !== "off" ? { aiReplayMode } : {}),
  };
  return { status: 200, headers: { "Cache-Control": "no-store" }, jsonBody: body };
}

app.http("config-flags", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "config/flags",
  handler: withCors(getFeatureFlags),
});
