#!/usr/bin/env bash
# Bump version (optional), prepend a release section to CHANGELOG.md while
# preserving curated entries and compare links, commit, and create an
# annotated vX.Y.Z tag.
#
# Usage: scripts/tag-release.sh [X.Y.Z]
#   With an argument: updates backend/package.json (and backend/package-lock.json
#   if present) to X.Y.Z, prepends the generated changelog section to CHANGELOG.md,
#   commits as "chore(release): vX.Y.Z", and creates annotated tag vX.Y.Z.
#   Without an argument: reads the version from backend/package.json.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/tag-release.sh [X.Y.Z]

Reads the release version from backend/package.json (or bumps it when X.Y.Z is
passed), prepends the new section from scripts/generate-changelog.sh into
CHANGELOG.md without overwriting existing entries, updates compare links,
commits backend/package.json + CHANGELOG.md as "chore(release): vX.Y.Z", and
creates annotated tag vX.Y.Z.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

if [ $# -gt 1 ]; then
  echo "Error: expected at most one argument (X.Y.Z)" >&2
  usage >&2
  exit 2
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

command -v node >/dev/null 2>&1 || {
  echo "Error: node is required to read/update package.json and CHANGELOG.md" >&2
  exit 1
}

semver_re='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'

bump_arg="${1:-}"
if [ -n "$bump_arg" ]; then
  version="${bump_arg#v}"
  if ! [[ "$version" =~ $semver_re ]]; then
    echo "Error: invalid semantic version '$bump_arg' (expected X.Y.Z)" >&2
    exit 1
  fi
  if [ -n "$(git status --porcelain)" ]; then
    echo "Error: working tree is not clean. Commit or stash changes before releasing." >&2
    exit 1
  fi
else
  version="$(node -p "require('./backend/package.json').version")"
  if ! [[ "$version" =~ $semver_re ]]; then
    echo "Error: invalid version '$version' in backend/package.json" >&2
    exit 1
  fi
  if ! git diff --cached --quiet; then
    echo "Error: staged changes present. Commit or unstage them before releasing." >&2
    exit 1
  fi
  dirty="$(git status --porcelain | awk '$2 != "backend/package.json" && $2 != "backend/package-lock.json"')"
  if [ -n "$dirty" ]; then
    echo "Error: working tree has uncommitted changes outside backend/package.json:" >&2
    printf '%s\n' "$dirty" >&2
    exit 1
  fi
fi

tag="v${version}"

if git rev-parse -q --verify "refs/tags/${tag}" >/dev/null; then
  echo "Error: tag '${tag}' already exists" >&2
  exit 1
fi

if [ ! -f CHANGELOG.md ]; then
  echo "Error: CHANGELOG.md not found at repository root" >&2
  exit 1
fi

if grep -qF "## [${version}]" CHANGELOG.md; then
  echo "Error: CHANGELOG.md already contains a section for [${version}]" >&2
  exit 1
fi

prev_tag="$(git -c versionsort.suffix=- tag --merged HEAD --sort=-v:refname | grep -E '^v[0-9]' | head -n 1 || true)"

repo_url=""
remote="$(git remote get-url origin 2>/dev/null || true)"
if [[ "$remote" =~ github\.com[:/]([^/]+)/([^/]+)$ ]]; then
  repo_url="https://github.com/${BASH_REMATCH[1]}/${BASH_REMATCH[2]%.git}"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

gen_args=(--to HEAD --version "$version")
if [ -n "$prev_tag" ]; then
  gen_args=(--from "$prev_tag" "${gen_args[@]}")
fi
if [ -n "$repo_url" ]; then
  gen_args+=(--repo-url "$repo_url")
fi

"$repo_root/scripts/generate-changelog.sh" "${gen_args[@]}" > "$tmp/generated.md"
awk '/^## \[/{found=1} found{print}' "$tmp/generated.md" > "$tmp/section.md"

if [ ! -s "$tmp/section.md" ]; then
  echo "Error: failed to generate changelog section for ${version}" >&2
  exit 1
fi

NEW_VERSION="$version" BUMP_PKG="${bump_arg:+1}" node -e '
  const fs = require("fs");
  const version = process.env.NEW_VERSION;
  if (process.env.BUMP_PKG) {
    const pkgPath = "backend/package.json";
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.version = version;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  }

  const lockPath = "backend/package-lock.json";
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    const rootMismatch = lock.version !== version;
    const pkgMismatch = lock.packages && lock.packages[""] && lock.packages[""].version !== version;
    if (rootMismatch || pkgMismatch) {
      lock.version = version;
      if (lock.packages && lock.packages[""]) {
        lock.packages[""].version = version;
      }
      fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
    }
  }
'

RELEASE_VERSION="$version" \
RELEASE_TAG="$tag" \
PREV_TAG="$prev_tag" \
REPO_URL="$repo_url" \
SECTION_FILE="$tmp/section.md" \
node -e '
  const fs = require("fs");
  const version = process.env.RELEASE_VERSION;
  const tag = process.env.RELEASE_TAG;
  const prevTag = process.env.PREV_TAG;
  let repoUrl = process.env.REPO_URL;
  const section = fs.readFileSync(process.env.SECTION_FILE, "utf8").trim();

  let changelog = fs.readFileSync("CHANGELOG.md", "utf8");

  const unreleasedHeadingRe = /^## \[Unreleased\][ \t]*$/m;
  const match = unreleasedHeadingRe.exec(changelog);
  if (!match) {
    console.error("Error: CHANGELOG.md is missing an \"## [Unreleased]\" heading");
    process.exit(1);
  }

  const insertPos = match.index + match[0].length;
  const before = changelog.slice(0, insertPos);
  const after = changelog.slice(insertPos).replace(/^\n*/, "");
  changelog = `${before}\n\n${section}\n\n${after}`;

  const unreleasedLinkRe = /^\[Unreleased\]:[ \t]+(.+)$/m;
  const linkMatch = unreleasedLinkRe.exec(changelog);
  if (!repoUrl && linkMatch) {
    const urlMatch = linkMatch[1].match(/^(https?:\/\/.+?)\/(compare|releases)\//);
    if (urlMatch) {
      repoUrl = urlMatch[1];
    }
  }

  if (repoUrl) {
    const newUnreleased = `[Unreleased]: ${repoUrl}/compare/${tag}...HEAD`;
    const newVersionLink = prevTag
      ? `[${version}]: ${repoUrl}/compare/${prevTag}...${tag}`
      : `[${version}]: ${repoUrl}/releases/tag/${tag}`;
    if (linkMatch) {
      changelog = changelog.replace(
        unreleasedLinkRe,
        `${newUnreleased}\n${newVersionLink}`
      );
    } else {
      changelog = changelog.replace(/\n*$/, `\n\n${newUnreleased}\n${newVersionLink}\n`);
    }
  }

  fs.writeFileSync("CHANGELOG.md", changelog);
'

files_to_stage=(backend/package.json CHANGELOG.md)
if [ -f backend/package-lock.json ] && ! git diff --quiet -- backend/package-lock.json; then
  files_to_stage+=(backend/package-lock.json)
fi

git add "${files_to_stage[@]}"
git commit -m "chore(release): ${tag}"
git tag -a "${tag}" -m "Release ${tag}"

echo "Created release commit and annotated tag ${tag}."
echo "Push with: git push origin HEAD ${tag}"
