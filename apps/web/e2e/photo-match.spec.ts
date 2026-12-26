import path from "node:path";
import { expect, test } from "@playwright/test";

/** Photo Match's result rows, with the match answered here. */
const row = (id: string, name: string, hexes: Record<string, string>, confidence: string) => ({
  polish: {
    id,
    shadeId: id,
    brand: "OPI",
    name,
    color: name,
    ...hexes,
    finishes: ["creme"],
    status: "owned",
    quantity: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  matchedColor: "#C2185B",
  distance: 0.01,
  confidence,
});

test("a color guessed from the shade's name says so instead of showing a match %", async ({ page }) => {
  const matches = [
    row("1", "Hot Pink", { vendorHex: "#C2185C" }, "high"),
    row("2", "Mirage", { nameHex: "#C2185C" }, "low"),
  ];
  const color = { hex: "#C2185B", fraction: 1, kind: "color" };
  await page.route("**/api/polishes/match-image", (route) =>
    route.fulfill({ json: { extractedColors: [color], matches, colorMatches: [{ hex: color.hex, matches }], candidateCount: 2, scope: "owned" } })
  );
  await page.goto("/polishes/match/");
  await page.locator("input[type=file]").first().setInputFiles(path.join(__dirname, "fixtures", "bottle-front.jpg"));
  const measured = page.getByRole("link", { name: /Hot Pink/ });
  const guessed = page.getByRole("link", { name: /Mirage/ });
  await expect(measured).toContainText("98%");
  await expect(guessed).toContainText("Estimated color");
  await expect(guessed).not.toContainText("%");
});
