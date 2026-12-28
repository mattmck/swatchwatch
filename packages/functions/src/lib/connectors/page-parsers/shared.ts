const LD_JSON_SCRIPT_REGEX = /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;

/** Type guard for a plain object (not null, not an array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every JSON-LD node of `type` on a page, `@graph` and list members included; broken blocks are skipped. */
export function jsonLdNodes(html: string, type: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(collect);
    if (!isRecord(value)) return;
    if (value["@type"] === type) nodes.push(value);
    else collect(value["@graph"]);
  };
  for (const [, body] of html.matchAll(LD_JSON_SCRIPT_REGEX)) {
    try {
      collect(JSON.parse(body.trim()));
    } catch {
      continue;
    }
  }
  return nodes;
}

/** A string trimmed, zero-width characters removed and spaces collapsed; "" for anything else. */
export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").replace(/\s+/g, " ").trim() : "";
}
