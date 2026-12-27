import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  HUE_FAMILY_ORDER,
  LIGHTNESS_BAND_ORDER,
  gapCellKey,
  type GapCellSupply,
  type GapSquaresResponse,
} from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { GAP_SQUARE_SQL } from "../lib/gap-square";
import { withCors } from "../lib/http";
import { NEAR_HEX_TIER_SQL } from "../lib/near-hex";
import { NOT_OWNED_SQL, POLISH_VISIBLE_SQL } from "./polishes";

/**
 * GET /api/catalog/gap-squares: per square of the Gap Map, how many color polishes the caller could
 * add, so "What to add next" names only squares the catalog can fill. One query, 40 pairs of
 * numbers. `available` equals the `total` of
 * `GET /api/polishes?gap=<square>&availability=not-owned&category=color`.
 */
export async function getGapSquares(
  _request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  try {
    const { rows } = await query<{ square: string } & GapCellSupply>(
      `SELECT ${GAP_SQUARE_SQL} AS square,
              COUNT(*)::int AS available,
              COUNT(*) FILTER (WHERE ${NEAR_HEX_TIER_SQL} = 0)::int AS measured
       FROM shade s
       LEFT JOIN user_inventory_item ui
         ON ui.shade_id = s.shade_id
        AND ui.user_id = $1
       WHERE ${POLISH_VISIBLE_SQL}
         AND s.product_category = 'color'
         AND ${NOT_OWNED_SQL}
         AND s.oklab_l IS NOT NULL
       GROUP BY 1`,
      [userId]
    );

    const squares: GapSquaresResponse["squares"] = {};
    for (const hueFamily of HUE_FAMILY_ORDER) {
      for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
        squares[gapCellKey({ hueFamily, lightnessBand })] = { available: 0, measured: 0 };
      }
    }
    for (const { square, available, measured } of rows) squares[square] = { available, measured };
    return { status: 200, jsonBody: { squares } satisfies GapSquaresResponse };
  } catch (error: unknown) {
    return internalServerError(context, error, "Failed to count catalog colors", "catalog.gap-squares");
  }
}

app.http("catalog-gap-squares", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "catalog/gap-squares",
  handler: withCors(withAuth(getGapSquares)),
});
