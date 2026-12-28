import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { NEAREST_COLORS_MAX, hexToOklab, type NearestColorsResponse, type ThermalState } from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { query } from "../lib/db";
import { finishFilterSql } from "../lib/detected-finishes";
import { internalServerError } from "../lib/errors";
import { canonicalizeFinishes, loadFinishCatalog } from "../lib/finishes";
import { withCors } from "../lib/http";
import { EXTRA_COLOR_JOIN_SQL, NEAR_HEX_TIER_SQL, oklabDistanceSql, parseHexListParam } from "../lib/near-hex";
import { NOT_OWNED_SQL, POLISH_VISIBLE_SQL } from "./polishes";

interface NearestRow {
  target: string;
  shadeId: string | null;
  brand: string;
  name: string;
  hex: string;
  role: ThermalState | null;
  distance: number;
}

/**
 * GET /api/catalog/nearest-colors?hex=RRGGBB,…[&brand=][&finish=]: for each color on its own, the
 * nearest measured color polish the caller does not own or have on the destash list
 * (`NOT_OWNED_SQL`), by either color of a thermal (#1070: the answer holds the color that matched, and
 * its `role` when it is the extra one). `GET /api/polishes?nearHex=` with several colors ranks by the
 * nearest of them and fills its page with the colors that have many polishes, so it cannot say that a
 * color has none (#1040). The visible shades are read once and each color picks its nearest among them:
 * 128 colors over 7,500 shades take the database about 40 ms.
 */
export async function getNearestColors(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const { searchParams } = new URL(request.url);
  const parsed = parseHexListParam(searchParams, "hex", NEAREST_COLORS_MAX);
  if (!parsed.ok) return { status: 400, jsonBody: { error: parsed.error } };
  if (parsed.targets.length === 0) return { status: 400, jsonBody: { error: "hex needs at least one color" } };

  try {
    const labs = parsed.targets.map((hex) => hexToOklab(hex));
    const params: unknown[] = [
      userId,
      parsed.targets,
      labs.map((lab) => lab.L),
      labs.map((lab) => lab.a),
      labs.map((lab) => lab.b),
    ];
    const conditions = [
      POLISH_VISIBLE_SQL,
      NOT_OWNED_SQL,
      `s.product_category = 'color'`,
      `${NEAR_HEX_TIER_SQL} = 0`,
    ];

    // The same brand and finish rules as GET /api/polishes.
    const brand = searchParams.get("brand")?.trim().toLowerCase();
    if (brand) {
      params.push(brand);
      conditions.push(`LOWER(TRIM(b.name_canonical)) = $${params.length}`);
    }
    const finish = searchParams.get("finish")?.trim().toLowerCase();
    if (finish) {
      const canonical = canonicalizeFinishes([finish], await loadFinishCatalog());
      const legacy = [...new Set([finish, ...canonical, ...(canonical.includes("creme") ? ["cream"] : [])])];
      params.push(canonical, legacy);
      conditions.push(finishFilterSql(`$${params.length - 1}`, `$${params.length}`));
    }

    const { rows } = await query<NearestRow>(
      `WITH visible AS MATERIALIZED (
         SELECT s.shade_id, b.name_canonical AS brand, s.shade_name_canonical AS name,
                COALESCE(NULLIF(s.vendor_hex, ''), s.detected_hex) AS hex,
                s.oklab_l, s.oklab_a, s.oklab_b,
                xc.hex AS extra_hex, xc.role AS extra_role,
                xc.oklab_l AS extra_l, xc.oklab_a AS extra_a, xc.oklab_b AS extra_b
         FROM shade s
         JOIN brand b ON b.brand_id = s.brand_id
         LEFT JOIN user_inventory_item ui
           ON ui.shade_id = s.shade_id
          AND ui.user_id = $1${EXTRA_COLOR_JOIN_SQL}
         WHERE ${conditions.join(" AND ")}
       ),
       candidate AS MATERIALIZED (
         SELECT shade_id, brand, name, hex, NULL::text AS role, oklab_l, oklab_a, oklab_b FROM visible
         UNION ALL
         SELECT shade_id, brand, name, extra_hex, extra_role, extra_l, extra_a, extra_b FROM visible WHERE extra_hex IS NOT NULL
       )
       SELECT t.hex AS target, n.shade_id::text AS "shadeId", n.brand, n.name, n.hex, n.role, n.distance
       FROM unnest($2::text[], $3::float8[], $4::float8[], $5::float8[]) AS t(hex, l, a, b)
       LEFT JOIN LATERAL (
         SELECT c.shade_id, c.brand, c.name, c.hex, c.role,
                ${oklabDistanceSql("c", { L: "t.l", a: "t.a", b: "t.b" })} AS distance
         FROM candidate c
         ORDER BY distance, c.shade_id, c.role NULLS FIRST
         LIMIT 1
       ) n ON TRUE`,
      params
    );

    const body: NearestColorsResponse = {
      colors: rows.map(({ target, shadeId, brand: brandName, name, hex, role, distance }) => ({
        hex: target,
        nearest:
          shadeId === null
            ? null
            : {
                shadeId,
                brand: brandName,
                name,
                hex: `#${hex.trim().replace(/^#/, "").toUpperCase()}`,
                ...(role ? { role } : {}),
                distance,
              },
      })),
    };
    return { status: 200, jsonBody: body };
  } catch (error: unknown) {
    return internalServerError(context, error, "Failed to find the nearest colors", "catalog.nearest-colors");
  }
}

app.http("catalog-nearest-colors", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "catalog/nearest-colors",
  handler: withCors(withAuth(getNearestColors)),
});
