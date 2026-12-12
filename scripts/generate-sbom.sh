#!/usr/bin/env bash
# Regenerate the CycloneDX SBOMs in sbom/ from the installed npm trees, then
# print the license audit summary.
#
# Usage: scripts/generate-sbom.sh
# Run `npm ci` in ., backend/, frontend/ and e2e/ first (Node 20, npm >= 10).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/sbom"
mkdir -p "$OUT"

for project in root backend frontend e2e; do
  dir="$ROOT"
  [ "$project" != root ] && dir="$ROOT/$project"
  echo "Generating sbom/$project.cdx.json" >&2
  (cd "$dir" && npm sbom --sbom-format cyclonedx --sbom-type application) > "$OUT/$project.cdx.json"
done

node "$ROOT/scripts/sbom-license-audit.js" "$OUT"/*.cdx.json
