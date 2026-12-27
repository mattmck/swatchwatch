// Adds the report-only Content-Security-Policy to the built out/staticwebapp.config.json. Run from the
// `build` script, with the same NEXT_PUBLIC_* values as `next build`.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { contentSecurityPolicy } from "./csp.mjs";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : join(webDir, "out");
nextEnv.loadEnvConfig(webDir, false, { info() {}, error: console.error });

const file = join(outDir, "staticwebapp.config.json");
const config = JSON.parse(readFileSync(file, "utf8"));
config.globalHeaders["content-security-policy-report-only"] = contentSecurityPolicy(process.env);
writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
console.log("build-csp: added the report-only policy to staticwebapp.config.json");
