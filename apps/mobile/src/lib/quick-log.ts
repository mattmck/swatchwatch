import type { ManicureCreateRequest } from "swatchwatch-shared";
import { createManicure } from "@/api/client";
import { newClientRequestId } from "./client-request-id";
import { createQuickLogAttempts, quickLog } from "./log-mani";

const attempts = createQuickLogAttempts(newClientRequestId);

/** "Log today's mani" from any one-tap button. */
export const logWithOneTap = (request: ManicureCreateRequest) => quickLog(request, createManicure, attempts);

/** Sign-out: forget which manis were logged today. */
export const clearQuickLogs = attempts.clear;
