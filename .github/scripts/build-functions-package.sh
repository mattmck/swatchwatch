#!/usr/bin/env bash
# Builds the Function App deploy package in the given folder: host.json, the bundled entry and the
# packages the bundle leaves out, in exactly the versions of package-lock.json.
#
#   build-functions-package.sh <deploy dir>
#
# Run `npm run build:deploy --workspace=packages/functions` first. The packages come from `npm ci`,
# not from `npm install` on a generated package.json: that resolved the caret ranges again on every
# deploy, so a release nobody had tested could reach production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEPLOY_DIR="${1:?usage: build-functions-package.sh <deploy dir>}"
rm -rf "$DEPLOY_DIR"
mkdir -p "$DEPLOY_DIR"
DEPLOY_DIR="$(cd "$DEPLOY_DIR" && pwd)"

cp "$ROOT/packages/functions/host.json" "$DEPLOY_DIR/"
cp "$ROOT/packages/functions/dist-bundle/index.js" "$DEPLOY_DIR/index.js"

# `npm ci` needs the manifests of every workspace to accept the lockfile, and nothing else.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$STAGE/"
for manifest in "$ROOT"/apps/*/package.json "$ROOT"/packages/*/package.json; do
  folder="$STAGE/${manifest#"$ROOT"/}"
  mkdir -p "$(dirname "$folder")"
  cp "$manifest" "$folder"
done
(cd "$STAGE" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline --workspace=packages/functions)

# Links to the workspaces themselves stay out: swatchwatch-shared is part of the bundle.
find "$STAGE/node_modules" -maxdepth 1 -type l -delete
cp -R "$STAGE/node_modules" "$DEPLOY_DIR/node_modules"
# A version that differs from the hoisted one sits in the workspace's own folder and wins over it.
if [ -d "$STAGE/packages/functions/node_modules" ]; then
  for nested in "$STAGE/packages/functions/node_modules"/* "$STAGE/packages/functions/node_modules"/@*/*; do
    name="${nested#"$STAGE/packages/functions/node_modules/"}"
    case "$name" in
      '*' | '@*/*') continue ;;
      @*/*) ;;
      @*) continue ;;
    esac
    rm -rf "${DEPLOY_DIR:?}/node_modules/$name"
    mkdir -p "$(dirname "$DEPLOY_DIR/node_modules/$name")"
    cp -R "$nested" "$DEPLOY_DIR/node_modules/$name"
  done
fi

# The entry point, and every direct dependency in the version that was installed. Loading each one
# here fails the deploy instead of the app when a package, or sharp's native part, is missing.
DEPLOY_DIR="$DEPLOY_DIR" ROOT="$ROOT" node <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { DEPLOY_DIR, ROOT } = process.env;
const source = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/functions/package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")).packages;
const load = createRequire(path.join(DEPLOY_DIR, "index.js"));
const dependencies = {};
for (const name of Object.keys(source.dependencies)) {
  if (name === "swatchwatch-shared") continue;
  const { version } = JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, "node_modules", name, "package.json"), "utf8"));
  const locked = (lock[`packages/functions/node_modules/${name}`] ?? lock[`node_modules/${name}`]).version;
  if (version !== locked) throw new Error(`${name} is ${version}, package-lock.json says ${locked}`);
  dependencies[name] = version;
  load(name);
}
const manifest = { name: source.name, version: source.version, main: "index.js", dependencies };
fs.writeFileSync(path.join(DEPLOY_DIR, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log("Packages in the deploy:", Object.entries(dependencies).map(([n, v]) => `${n}@${v}`).join(" "));
NODE
