---
name: secret-scan
description: On-demand secret scan of the working tree and git history
allowed-tools: [read, grep, glob, exec]
subagent: true
---

Run a read-only full-repository secret audit without modifying any files (this is a manual audit complement to the commit-time enforcement hooks):

1. Run `./scripts/scan-secrets.sh --all` to scan the full working tree for credential patterns and high-entropy secrets.
2. Check if `gitleaks` is installed (`command -v gitleaks`). If available, run `gitleaks detect --no-banner --redact` to scan git history as well; if unavailable, note that git history scanning was skipped because `gitleaks` is not installed.
3. Check for tracked environment files that should not be committed: `git ls-files '*.env*' | grep -v '\.example$' || true`.
4. Never print raw secret values in full — redact them in your output.
5. Report each finding as `severity — file:line — issue — fix`, followed by a short summary. Do not attempt fixes.
