import { app, type HttpResponseInit } from "@azure/functions";
import { withAuth } from "../lib/auth";
import { withCors } from "../lib/http";

/**
 * POST /api/voice — not built (#1023). It says so instead of answering 200 with an empty result, and
 * never reads the recording. No client calls it; the design is `docs/voice-rapid-add-design.md`.
 */
async function processVoiceInput(): Promise<HttpResponseInit> {
  return {
    status: 501,
    jsonBody: { error: "Adding polishes by voice is not available yet.", code: "voice_not_available" },
  };
}

app.http("voice-process", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "voice",
  handler: withCors(withAuth(processVoiceInput)),
});
