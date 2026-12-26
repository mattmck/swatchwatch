import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAuth } from "../lib/auth";
import { withCors } from "../lib/http";
import { RequestBodyError, readBytesCapped } from "../lib/request-body";

/** Largest accepted recording. */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

interface ParsedPolishDetails {
  brand: string | null;
  name: string | null;
  color: string | null;
  finish: string | null;
  collection: string | null;
  quantity: number | null;
  confidence: number;
}

async function processVoiceInput(
  request: HttpRequest,
  context: InvocationContext,
  _userId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/voice - Processing voice input");

  const contentType = request.headers.get("content-type") || "";

  if (!contentType.includes("audio/") && !contentType.includes("multipart/form-data")) {
    return {
      status: 400,
      jsonBody: {
        error: "Invalid content type. Expected audio/* or multipart/form-data with an audio file.",
      },
    };
  }

  try {
    // Read the raw audio data from the request body
    const audioData = await readBytesCapped(request, MAX_AUDIO_BYTES);

    if (!audioData || audioData.byteLength === 0) {
      return {
        status: 400,
        jsonBody: { error: "No audio data received" },
      };
    }

    context.log(`Received audio data: ${audioData.byteLength} bytes`);

    // TODO: Send audio to Azure Speech Service for transcription
    // const speechKey = process.env.AZURE_SPEECH_KEY;
    // const speechRegion = process.env.AZURE_SPEECH_REGION;
    const transcription = ""; // Placeholder for speech-to-text result

    // TODO: Send transcription to Azure OpenAI to parse polish details
    // const openaiEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
    // const openaiKey = process.env.AZURE_OPENAI_KEY;
    const parsedDetails: ParsedPolishDetails = {
      brand: null,
      name: null,
      color: null,
      finish: null,
      collection: null,
      quantity: null,
      confidence: 0,
    };

    return {
      status: 200,
      jsonBody: {
        message: "Voice input processed",
        transcription,
        parsedDetails,
      },
    };
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return { status: error.status, jsonBody: { error: error.message } };
    }
    context.error("Failed to process voice input");
    return {
      status: 500,
      jsonBody: { error: "Failed to process voice input" },
    };
  }
}

app.http("voice-process", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "voice",
  handler: withCors(withAuth(processVoiceInput)),
});
