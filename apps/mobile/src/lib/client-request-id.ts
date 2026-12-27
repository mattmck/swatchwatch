import { randomUUID } from "expo-crypto";

/** One UUID per mani the user means to log, sent with every attempt (`ManicureCreateRequest.clientRequestId`). */
export const newClientRequestId = (): string => randomUUID();
