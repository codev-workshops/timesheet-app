#!/usr/bin/env bash
# Reinstall every npm project (including optional dependencies, which the
# production Docker image ships), regenerate the CycloneDX SBOMs in sbom/,
# then print the license audit summary.
#
# Usage: scripts/generate-sbom.sh   (Node 20, npm >= 10)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/sbom"
CYCLONEDX_NPM="@cyclonedx/cyclonedx-npm@4.2.1"
mkdir -p "$OUT"

for project in root backend frontend e2e; do
  dir="$ROOT"
  [ "$project" != root ] && dir="$ROOT/$project"
  echo "Generating sbom/$project.cdx.json" >&2
  (
    cd "$dir"
    npm ci --include=optional --no-audit --no-fund >&2
    npx --yes "$CYCLONEDX_NPM" --spec-version 1.5 --output-format JSON \
      --flatten-components --output-reproducible --output-file "$OUT/$project.cdx.json"
  )
done

node "$ROOT/scripts/sbom-license-audit.js" "$OUT"/*.cdx.json
