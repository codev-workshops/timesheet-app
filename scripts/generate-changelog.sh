#!/usr/bin/env bash
# Regenerate a Keep a Changelog style CHANGELOG from git history by parsing
# Conventional Commits (type(scope)!: subject, plus BREAKING CHANGE footers).
#
# Usage: scripts/generate-changelog.sh [options]
#   -o, --output FILE    write to FILE instead of stdout (e.g. CHANGELOG.md)
#   -f, --from REF       start of a single range (exclusive)
#   -t, --to REF         end of a single range (inclusive); default: HEAD
#   -v, --version NAME   heading for a single range (e.g. 1.0.0); default: "Unreleased"
#   -d, --date DATE      date for that heading; default: date of the --to commit
#   Without --from/--version, one section is written per tag (version-sorted, newest first),
#   plus [Unreleased] for commits after the latest tag.
#   -a, --all            also list test/ci/docs/style/build/chore commits under "Changed"
#   -r, --repo-url URL   link commits/PRs (default: derived from the origin remote)
#   -h, --help           show this help
#
# Mapping (first match wins):
#   any commit with "!" after the type or a BREAKING CHANGE footer -> Changed, prefixed **BREAKING**
#   subject/body mentions deprecat*                                -> Deprecated
#   type security, or fix/deps commits mentioning CVE, injection,
#   ReDoS, CORS, secret, credential, vulnerab*, leak or rate-limit -> Security
#   feat                                                           -> Added
#   fix                                                            -> Fixed
#   revert, or subject starting with remove/drop/delete            -> Removed
#   refactor, perf, deps, chore(deps)                              -> Changed
#   chore whose subject mentions dependenc*/bump                   -> Changed
#   test, ci, docs, style, build, chore                            -> skipped unless --all
# Non-conventional subjects are classified by their first word
# (Add/Implement/Introduce -> Added, Fix/Preserve/Normalize/Prevent -> Fixed,
#  Remove/Drop -> Removed, Revert -> Removed, otherwise Changed).
# Merge commits and upstream "Sync content from" commits are skipped; each commit is linked to the "Merge pull request #N"
# that brought it into the first-parent history, when there is one.
set -euo pipefail

usage() { sed -n '2,/^set -euo/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; }

output="" from="" to="HEAD" version="" date="" include_all=0 repo_url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o|--output) output="$2"; shift 2 ;;
    -f|--from) from="$2"; shift 2 ;;
    -t|--to) to="$2"; shift 2 ;;
    -v|--version) version="$2"; shift 2 ;;
    -d|--date) date="$2"; shift 2 ;;
    -a|--all) include_all=1; shift ;;
    -r|--repo-url) repo_url="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

git rev-parse --git-dir >/dev/null 2>&1 || { echo "Not inside a git repository" >&2; exit 1; }
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "Warning: shallow clone; run 'git fetch --unshallow' for the full history" >&2
fi

if [ -z "$repo_url" ]; then
  remote="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$remote" =~ github\.com[:/]([^/]+)/([^/]+)$ ]]; then
    repo_url="https://github.com/${BASH_REMATCH[1]}/${BASH_REMATCH[2]%.git}"
  fi
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

security_re='(cve|ghsa-|injection|redos|cors|secret|credential|vulnerab|leak|rate[- ]?limit|xss|csrf)'
cc_re='^([a-zA-Z]+)(\(([^)]*)\))?(!)?:[[:space:]]*(.*)$'

first_word() { printf '%s' "$1" | awk '{ print tolower($1) }'; }
capitalize() { printf '%s' "$1" | awk '{ print toupper(substr($0, 1, 1)) substr($0, 2) }'; }

# render_section RANGE HEADING: print one "## HEADING" block for the commits in RANGE.
render_section() {
  local range="$1" heading="$2" section
  for section in Added Changed Deprecated Removed Fixed Security; do : > "$tmp/$section"; done

  # commit sha -> PR number, from first-parent "Merge pull request #N" merges.
  : > "$tmp/prs"
  git log --first-parent --merges --format='%H %s' "$range" | while read -r merge subject; do
    if [[ "$subject" =~ ^Merge\ pull\ request\ \#([0-9]+) ]]; then
      git rev-list "$merge^1..$merge^2" | sed "s/\$/ ${BASH_REMATCH[1]}/" >> "$tmp/prs"
    fi
  done

  git log --no-merges --reverse --format='%H%x1f%s%x1f%b%x1e' "$range" |
  while IFS=$'\x1f' read -r -d $'\x1e' sha subject body; do
    sha="${sha#$'\n'}"
    [ -z "$sha" ] && continue
    [[ "$subject" == "Sync content from "* ]] && continue
    local type="" scope="" bang="" text="$subject" lower breaking=0 section="" line short pr
    if [[ "$subject" =~ $cc_re ]]; then
      type="$(printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]')"
      scope="${BASH_REMATCH[3]}"
      bang="${BASH_REMATCH[4]}"
      text="${BASH_REMATCH[5]}"
    fi
    lower="$(printf '%s\n%s' "$subject" "$body" | tr '[:upper:]' '[:lower:]')"
    if [ -n "$bang" ] || printf '%s\n' "$body" | grep -Eq '^BREAKING[ -]CHANGE:'; then breaking=1; fi

    if [ -z "$type" ]; then
      case "$(first_word "$subject")" in
        add|adds|added|implement|implements|introduce|introduces|create|creates) type="feat" ;;
        fix|fixes|fixed|preserve|normalize|normalise|prevent|handle|correct|resolve) type="fix" ;;
        remove|removes|drop|drops|delete|deletes) type="remove" ;;
        revert|reverts) type="revert" ;;
        *) type="other" ;;
      esac
    fi

    if [ "$breaking" -eq 1 ]; then
      section="Changed"
    elif [[ "$lower" == *deprecat* ]]; then
      section="Deprecated"
    elif [ "$type" = "security" ] || { [[ "$type" =~ ^(fix|deps|chore|other)$ ]] && [[ "$lower" =~ $security_re ]]; }; then
      section="Security"
    else
      case "$type" in
        feat) section="Added" ;;
        fix) section="Fixed" ;;
        revert|remove) section="Removed" ;;
        refactor|perf|deps|other) section="Changed" ;;
        chore)
          if [ "$scope" = "deps" ] || [[ "$text" =~ [Dd]ependenc|[Bb]ump ]]; then section="Changed"; fi ;;
      esac
      if [ -z "$section" ] && [ "$include_all" -eq 1 ]; then section="Changed"; fi
      if [[ "$section" =~ ^(Added|Changed|Fixed)$ ]] && [[ "$(first_word "$text")" =~ ^(remove|drop|delete)$ ]]; then
        section="Removed"
      fi
    fi
    [ -z "$section" ] && continue

    line="- "
    [ "$breaking" -eq 1 ] && line+="**BREAKING** "
    [ -n "$scope" ] && line+="**${scope}:** "
    line+="$(capitalize "$text")"
    short="${sha:0:7}"
    pr="$(awk -v s="$sha" '$1 == s { print $2; exit }' "$tmp/prs")"
    if [ -n "$repo_url" ]; then
      line+=" ([${short}](${repo_url}/commit/${sha})"
      [ -n "$pr" ] && line+=", [#${pr}](${repo_url}/pull/${pr})"
      line+=")"
    else
      line+=" (${short}${pr:+, #${pr}})"
    fi
    printf '%s\n' "$line" >> "$tmp/$section"
  done

  echo
  echo "## $heading"
  local empty=1
  for section in Added Changed Deprecated Removed Fixed Security; do
    if [ -s "$tmp/$section" ]; then
      empty=0
      echo
      echo "### $section"
      echo
      cat "$tmp/$section"
    fi
  done
  if [ "$empty" -eq 1 ]; then
    echo
    echo "_No notable changes._"
  fi
}

heading_for() { # heading_for NAME REF
  if [ "$1" = "Unreleased" ]; then echo "[Unreleased]"; else echo "[$1] - ${date:-$(git log -1 --format=%ad --date=short "$2")}"; fi
}

{
  echo "# Changelog"
  echo
  echo "All notable changes to this project will be documented in this file."
  echo
  echo "The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),"
  echo "and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)."

  if [ -n "$from" ] || [ -n "$version" ]; then
    range="$to"
    [ -n "$from" ] && range="$from..$to"
    render_section "$range" "$(heading_for "${version:-Unreleased}" "$to")"
  else
    mapfile -t tags < <(git tag --merged "$to" --sort=-v:refname)
    if [ "${#tags[@]}" -eq 0 ]; then
      render_section "$to" "[Unreleased]"
    else
      render_section "${tags[0]}..$to" "[Unreleased]"
      for i in "${!tags[@]}"; do
        tag="${tags[$i]}"
        prev="${tags[$((i + 1))]:-}"
        render_section "${prev:+$prev..}$tag" "[${tag#v}] - $(git log -1 --format=%ad --date=short "$tag")"
      done
    fi
  fi
} > "$tmp/out"

if [ -n "$output" ]; then
  cp "$tmp/out" "$output"
  echo "Wrote $output" >&2
else
  cat "$tmp/out"
fi
