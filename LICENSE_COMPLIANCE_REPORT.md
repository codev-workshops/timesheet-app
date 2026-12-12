# License Compliance Report

Audit of every npm dependency (direct and transitive, production and development) in timesheet-app, for commercial use of the project (MIT-licensed).

- **Generated:** 2026-12-12, Node 20.20.2 / npm 10.8.2, from the committed lockfiles (`npm ci`)
- **Generated with:** `@cyclonedx/cyclonedx-npm@4.2.1` (`--flatten-components --output-reproducible`). That tool's output is in [`sbom/`](sbom/) as CycloneDX 1.5 JSON. `npm sbom --sbom-format cyclonedx` was tried first and not used, for three reasons: it fails on the root package (`EINVALIDPURLTYPE`), it repeats `bom-ref`s for packages installed at more than one path (e.g. `debug@4.4.3`, `semver@7.8.6`), and it drops `UNLICENSED` and old-style `licenses` arrays.
- **Regenerate:** `scripts/generate-sbom.sh` reinstalls each project with `npm ci --include=optional`, rebuilds the SBOMs and prints this audit. `node scripts/sbom-license-audit.js sbom/*.cdx.json` exits 1 on any copyleft or restrictive license, including `UNLICENSED`

## Verdict

**No copyleft (GPL, AGPL, LGPL, MPL, EPL, CDDL) or restrictive (non-commercial, source-available, `UNLICENSED`) licenses were found** in any of the 793 distinct packages. One shipped package, `png-js@1.1.0`, has no license in its `package.json`. It ships an MIT license file, so it is low risk. No dependency replacement is required.

## Scope

| Project | SBOM | Components | Production | Development | Direct deps |
|---|---|---:|---:|---:|---:|
| Backend (Express API, shipped in Docker image) | [`sbom/backend.cdx.json`](sbom/backend.cdx.json) | 574 | 267 | 307 | 14 |
| Frontend (React SPA, bundled into the image) | [`sbom/frontend.cdx.json`](sbom/frontend.cdx.json) | 365 | 119 | 246 | 30 |
| E2E tests (Playwright) | [`sbom/e2e.cdx.json`](sbom/e2e.cdx.json) | 6 | 0 | 6 | 3 |
| Repo tooling (Husky) | [`sbom/root.cdx.json`](sbom/root.cdx.json) | 1 | 0 | 1 | 1 |
| **Total (distinct `name@version`)** | | **793** | **350** | | |

"Production" means packages that `npm ci --only=production` installs, which is what the Dockerfile copies into the runtime image (backend) or what Vite can bundle into `dist/` (frontend). That includes the 72 optional packages of `sqlite3`'s `node-gyp` build toolchain. Development packages are used only to build, lint and test and are not distributed.

As a cross-check, every entry in the four `package-lock.json` files (575 backend, 415 frontend) was also classified from its `license` field. These counts include platform-specific optional packages that the Linux SBOMs leave out, such as other `@esbuild/*` and `@rollup/*` builds. The result was the same: no copyleft or restrictive licenses.

Not covered by the npm SBOMs:
- `ml/requirements.txt` (pandas, scikit-learn, joblib: BSD-3-Clause; m2cgen: MIT). It is used only for offline training. The Docker image ships only the exported `model.json`, not Python or these packages.
- The SQLite C library compiled into `sqlite3`'s native binary. SQLite is public domain.

## License types found

Distinct packages across all projects:

| License | All | Production | Type | Obligation for commercial use |
|---|---:|---:|---|---|
| MIT | 645 | 288 | Permissive | Keep copyright and license notice |
| ISC | 65 | 37 | Permissive | Keep notice |
| BSD-3-Clause | 29 | 13 | Permissive | Keep notice; no endorsement use of names |
| Apache-2.0 | 26 | 3 | Permissive | Keep license (none of the 3 production packages ship a NOTICE file); patent grant |
| BSD-2-Clause | 11 | 2 | Permissive | Keep notice |
| BlueOak-1.0.0 | 6 | 2 | Permissive | Keep notice |
| MIT-0, 0BSD, CC0-1.0 | 4 | 1 | Permissive / public domain | None |
| (MIT OR WTFPL), (BSD-2-Clause OR MIT OR Apache-2.0), (MIT OR CC0-1.0) | 3 | 2 | Permissive, dual-licensed | Use the MIT option |
| (MIT AND Zlib) | 1 | 1 | Permissive | Keep both notices |
| Python-2.0 | 1 | 0 | Permissive (PSF) | Keep notice |
| CC-BY-4.0 | 1 | 0 | Attribution (data) | Credit the source if the data is redistributed |
| None declared | 1 | 1 | Unknown (see below) | Verify manually |
| GPL / AGPL / LGPL / other copyleft | **0** | **0** | | |
| Non-commercial / source-available / proprietary | **0** | **0** | | |

## Flagged dependencies

Risk ratings: **High** = copyleft or restrictive in shipped code (blocks commercial distribution); **Medium** = copyleft in dev tooling only, or no license found at all; **Low** = permissive in practice but needs a metadata fix or attribution; **Info** = permissive with a condition worth knowing about.

| # | Package | Project / scope | Path | License | Risk | Finding and action |
|---|---|---|---|---|---|---|
| 1 | `png-js@1.1.0` | backend / **prod**, transitive | `pdfkit@0.13.0 → png-js` | None declared in `package.json` | **Low** | Ships an MIT `LICENSE` file (© 2017 Devon Govett), and the npm registry lists it as MIT. Only the `license` field is missing, so SBOM tools report it as unknown. Record it as MIT. To fix it at the source, upgrade `pdfkit` (see Recommended replacements). |
| 2 | `exit@0.1.2` | backend / dev, transitive | `jest@29.7.0 → @jest/core → exit` | MIT (old-style `licenses: [{type: "MIT"}]` array) | **Info** | The SBOM records it as MIT, but tools that read only the `license` field (including `npm sbom`) report no license. Used only by the test runner and never distributed. It goes away with Jest 30, which uses `exit-x` (MIT). |
| 3 | `caniuse-lite@1.0.30001828` | backend + frontend / dev, transitive | `browserslist` (via Babel / Vite) | CC-BY-4.0 | **Low** | Browser-support data used at build time only. It is not bundled into `dist/` or the image. Only redistributing the data itself requires attribution. |
| 4 | `expand-template@2.0.3`, `rc@1.2.8` | backend / prod, transitive | `sqlite3 → prebuild-install` | MIT OR WTFPL; BSD-2-Clause OR MIT OR Apache-2.0 | **Info** | Dual-licensed. Use them under MIT. They run only at install time, to fetch the native `sqlite3` binary. |
| 5 | `pako@1.0.11` | backend / prod, transitive | `png-js → browserify-zlib → pako` | MIT AND Zlib | **Info** | Both licenses are permissive. Keep both notices in third-party attributions. |
| 6 | `tar@8.0.5`, `minipass-flush@1.0.7`, `graceful-fs@4.2.12` (+ dev-only `minimatch@11`, `lru-cache@11`, `@isaacs/nonrecursive-glob-match`) | backend / prod (`sqlite3` and its optional `node-gyp`), rest dev | `sqlite3 → tar` (override); `sqlite3 → node-gyp → …` | BlueOak-1.0.0 | **Info** | Permissive (OSI-approved). Keep the notice. The SBOM marks `graceful-fs` as dev because jest also uses it, but `node-gyp` ships it too. |
| 7 | `detect-libc`, `ecdsa-sig-formatter`, `tunnel-agent` | backend / prod, transitive | `sqlite3 → prebuild-install`; `jsonwebtoken → jws → jwa` | Apache-2.0 | **Info** | Permissive. None of them ships a `NOTICE` file, so keeping the license text is enough. |
| 8 | `argparse@2.0.1` | frontend / dev, transitive | `eslint → @eslint/eslintrc → js-yaml` | Python-2.0 | **Info** | Permissive (PSF). Lint-time only. |

**Watch item:** `@mui/x-date-pickers` (direct, frontend) is MIT, but its `-pro` and `-premium` variants are commercially licensed. Importing from `@mui/x-date-pickers-pro` or `@mui/x-*-premium` would need a paid MUI X license.

## Recommended replacements

No dependency is copyleft or restrictive, so no replacement is required for compliance. No dependency was swapped in this change, because the only candidates require breaking upgrades:

| Flag | Option | Why it is not in this PR |
|---|---|---|
| #1 `png-js@1.1.0` (no license field) | Upgrade `pdfkit` `^0.13.0` → `^0.21.0`, which depends on `png-js@^3.0.0` (declares MIT) and `fflate` instead of `browserify-zlib`/`pako` | pdfkit 0.14–0.21 are breaking 0.x releases (fontkit 1 → 3, new crypto deps) that change the PDF report export. This needs its own PR with PDF export tests. Licensing does not require it, because 1.1.0 is already MIT. |
| #2 `exit@0.1.2` (old-style metadata) | Upgrade `jest` 29 → 30 (`exit` → `exit-x`, MIT) | Major test-runner upgrade. A known gotcha: Jest 30 still pins a glob version that `npm audit` flags. This is dev-only, so there is no distribution impact. |

## Changes in this PR

- `sbom/*.cdx.json`: CycloneDX SBOMs for every npm project.
- `scripts/generate-sbom.sh`: regenerates the SBOMs. `scripts/sbom-license-audit.js` (Node, no dependencies) parses SPDX expressions (`AND` binds tighter than `OR`), summarizes the licenses and exits 1 on copyleft or restrictive licenses, so it can serve as a CI gate later.
- Root `package.json`: added `"version": "0.0.0"` so `npm sbom` and other tools can build a package URL for the root package. Nothing else changes.

## Further recommendations

1. Add `node scripts/sbom-license-audit.js sbom/*.cdx.json` (after `scripts/generate-sbom.sh`) to PR checks so a new copyleft dependency fails CI.
2. Regenerate and publish the SBOMs with each release (see `docs/` release notes), and attach them to the Docker image (for example as an OCI SBOM attestation).
3. Ship a `THIRD_PARTY_NOTICES` file with the image covering the 350 production packages (MIT, BSD and Apache-2.0 all require keeping the notice when you redistribute). A tool such as `license-checker-rseidelsohn` (run with `--production`) can generate it from `node_modules`.
