import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { LookTrendsResponse } from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import {
  ARRIVAL_COLORS_SQL,
  ARRIVAL_DAYS,
  ARRIVAL_FINISHES_SQL,
  arrivalTrendSets,
  type ArrivalColorRow,
  type ArrivalFinishRow,
} from "../lib/look-arrivals";

/**
 * GET /api/looks/trends: the trend sets computed from the catalog's new arrivals (#999). The written
 * sets (seasons, holidays) are in swatchwatch-shared and need no request. Two aggregates over the
 * catalog, no rows of anyone's: the caller's inventory only decides which brands are "yours". An empty
 * list is a normal answer (a small catalog, or nothing new).
 */
export async function getLookTrends(
  _request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  try {
    const params = [userId, ARRIVAL_DAYS];
    const [colors, finishes] = await Promise.all([
      query<ArrivalColorRow>(ARRIVAL_COLORS_SQL, params),
      query<ArrivalFinishRow>(ARRIVAL_FINISHES_SQL, params),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    return { status: 200, jsonBody: { sets: arrivalTrendSets(colors.rows, finishes.rows, today) } satisfies LookTrendsResponse };
  } catch (error: unknown) {
    return internalServerError(context, error, "Failed to load trends", "looks.trends");
  }
}

app.http("look-trends", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "looks/trends",
  handler: withCors(withAuth(getLookTrends)),
});
