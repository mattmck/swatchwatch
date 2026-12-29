import type { NextConfig } from "next";

// Only for the second `next dev` of the browser tests (`e2e/mock-sign-in.ts`), never a build: its own
// folder, as Next runs one dev server per folder, and nothing written to tsconfig.json or AGENTS.md.
const gateServer: NextConfig = {
  distDir: ".next-gate",
  typescript: { tsconfigPath: "tsconfig.gate.json" },
  experimental: { agentUpgrade: false },
};

const nextConfig: NextConfig = {
  // Azure Static Web Apps requires a static artifact output folder containing index.html.
  // This enables Next.js static export to `apps/web/out`.
  output: "export",
  trailingSlash: true,
  ...(process.env.SWATCHWATCH_GATE_SERVER === "true" ? gateServer : {}),
};

export default nextConfig;
