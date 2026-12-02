# Security Backlog

Consolidated findings from the security scans of both repositories (base branch `develop`; neither repo has `develop-asiri`).

| Repo | Scanner | Command |
|---|---|---|
| timesheet-app | npm audit | `npm audit --json` in `frontend/` and `backend/` |
| timesheet-app | ESLint | `npx eslint . --format json` (repo config, `frontend/`: 0 findings) + `eslint-plugin-security` pass over `backend/src`, `frontend/src` |
| uc-cve-remediation-regulatory-compliance | OWASP Dependency-Check 12.1.0 | `./gradlew dependencyCheckAnalyze` |

## Summary

| Repo | CRITICAL | HIGH | MEDIUM | LOW (not listed) |
|---|---|---|---|---|
| timesheet-app | 4 | 88 | 72 | 9 |
| uc-cve-remediation-regulatory-compliance | pending | pending | pending | pending |

Each npm row is one advisory against one vulnerable package (direct or transitive). CVSS is the GitHub Advisory / NVD base score (v3.1 where available, otherwise v4.0). ESLint rules have no CVSS score; their CWE is shown instead. **Status** shows whether the remediation PR [timesheet-app#178](https://github.com/codev-workshops/timesheet-app/pull/178) fixes the finding, based on the post-fix `npm audit` rescan.

> **uc-cve-remediation-regulatory-compliance: pending.** The OWASP DC scan is still downloading the NVD database (no `NVD_API_KEY`; the first attempt failed with NVD HTTP 524 and is being retried). Its findings will be added to this file when the scan finishes.

## CRITICAL (4)

| # | Repo | Dependency / file | CVE / rule ID | CVSS | Summary | Status |
|---|---|---|---|---|---|---|
| 1 | timesheet-app | `backend` › cross-spawn >=7.0.0 <7.1.0 | CVE-2026-137199 / GHSA-ghv9-86vm-4v8m | 9.2 (v4.0) | cross-spawn: Command injection on Windows when spawning batch files | Fixed in PR #178 |
| 2 | timesheet-app | `frontend` › cross-spawn >=7.0.0 <7.1.0 | CVE-2026-137199 / GHSA-ghv9-86vm-4v8m | 9.2 (v4.0) | cross-spawn: Command injection on Windows when spawning batch files | Fixed in PR #178 |
| 3 | timesheet-app | `backend` › proxy-addr >=1.1.0 <2.0.8 | CVE-2026-90711 / GHSA-jqcg-44mw-7w3h | 9.1 (v3.1) | proxy-addr vulnerable to IP spoofing via IPv4-mapped IPv6 trust subnet | Fixed in PR #178 |
| 4 | timesheet-app | `backend` › tar <=7.5.18 | CVE-2026-59873 / GHSA-23hp-3jrh-7fpw | 7.5 (v3.1) | node-tar: Decompression/parse DoS via unlimited input | Fixed in PR #178 |

## HIGH (88)

| # | Repo | Dependency / file | CVE / rule ID | CVSS | Summary | Status |
|---|---|---|---|---|---|---|
| 1 | timesheet-app | `frontend` › flatted <=3.4.1 | CVE-2026-33228 / GHSA-rf6f-7fwh-wjgh | 8.9 (v4.0) | Prototype Pollution via parse() in NodeJS flatted | Fixed in PR #178 |
| 2 | timesheet-app | `backend` › tar <=7.5.3 | CVE-2026-23950 / GHSA-r6q2-hw4h-h46w | 8.8 (v3.1) | Race Condition in node-tar Path Reservations via Unicode Ligature Collisions on macOS APFS | Fixed in PR #178 |
| 3 | timesheet-app | `frontend` › rollup >=4.0.0 <4.59.0 | CVE-2026-27606 / GHSA-mw96-cpmx-2vgc | 8.8 (v4.0) | Rollup 4 has Arbitrary File Write via Path Traversal | Fixed in PR #178 |
| 4 | timesheet-app | `backend` › minimatch <3.1.3 | CVE-2026-26996 / GHSA-3ppc-4f35-3m26 | 8.7 (v4.0) | minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern | Fixed in PR #178 |
| 5 | timesheet-app | `frontend` › axios >=1.0.0 <1.16.0 (direct) | CVE-2026-44494 / GHSA-35jp-ww65-95wh | 8.7 (v3.1) | axios Vulnerable to Full Man-in-the-Middle via Prototype Pollution Gadget in `config.proxy` | Fixed in PR #178 |
| 6 | timesheet-app | `frontend` › minimatch <3.1.3 | CVE-2026-26996 / GHSA-3ppc-4f35-3m26 | 8.7 (v4.0) | minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern | Fixed in PR #178 |
| 7 | timesheet-app | `frontend` › react-router >=6.0.0 <7.18.3 | CVE-2026-139998 / GHSA-x8j4-g9rr-8j87 | 8.7 (v4.0) | React Router: Polynomial-time ReDoS in matchPath and matchRoutes trailing-slash handling | Fixed in PR #178 |
| 8 | timesheet-app | `frontend` › react-router >=7.0.0 <7.18.0 | CVE-2026-55685 / GHSA-chx6-hx7r-mcp5 | 8.7 (v4.0) | React Router: Unauthenticated Denial of Service via Inefficient Route Matching | Fixed in PR #178 |
| 9 | timesheet-app | `backend` › tar <7.5.7 | CVE-2026-24842 / GHSA-34x7-hfp2-rc4v | 8.2 (v3.1) | node-tar Vulnerable to Arbitrary File Creation/Overwrite via Hardlink Path Traversal | Fixed in PR #178 |
| 10 | timesheet-app | `backend` › tar <=7.5.10 | CVE-2026-31802 / GHSA-9ppj-qmqm-q256 | 8.2 (v4.0) | node-tar Symlink Path Traversal via Drive-Relative Linkpath | Fixed in PR #178 |
| 11 | timesheet-app | `backend` › tar <=7.5.2 | CVE-2026-23745 / GHSA-8qq5-rm4j-mr97 | 8.2 (v4.0) | node-tar is Vulnerable to Arbitrary File Overwrite and Symlink Poisoning via Insufficient Path Sanitization | Fixed in PR #178 |
| 12 | timesheet-app | `backend` › tar <=7.5.9 | CVE-2026-29786 / GHSA-qffp-2rhf-9h96 | 8.2 (v4.0) | tar has Hardlink Path Traversal via Drive-Relative Linkpath | Fixed in PR #178 |
| 13 | timesheet-app | `frontend` › axios >=1.0.0 <1.16.0 (direct) | CVE-2026-44487 / GHSA-p92q-9vqr-4j8v | 8.2 (v4.0) | Axios: Proxy-Authorization Credential Leak to Origin Server Across HTTP-to-HTTPS Redirect in Axios Node.js HTTP Adapter | Fixed in PR #178 |
| 14 | timesheet-app | `frontend` › axios >=1.13.0 <1.20.0 (direct) | CVE-2026-101901 / GHSA-542g-h47m-68v8 | 8.2 (v4.0) | Axios: Denial of Service via Unhandled 'error' Event in HTTP/2 ClientHttp2Session Initialization | Fixed in PR #178 |
| 15 | timesheet-app | `frontend` › react-router >=7.0.0 <7.12.0 | CVE-2026-21884 / GHSA-8v8x-cx79-35w7 | 8.2 (v3.1) | React Router SSR XSS in ScrollRestoration | Fixed in PR #178 |
| 16 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.1 (direct) | CVE-2026-39363 / GHSA-p9ff-h696-f583 | 8.2 (v4.0) | Vite Vulnerable to Arbitrary File Read via Vite Dev Server WebSocket | Fixed in PR #178 |
| 17 | timesheet-app | `frontend` › vite >=7.1.0 <=7.3.1 (direct) | CVE-2026-39364 / GHSA-v2wj-q39q-566r | 8.2 (v4.0) | Vite: `server.fs.deny` bypassed with queries | Fixed in PR #178 |
| 18 | timesheet-app | `frontend` › react-router >=7.0.0 <=7.14.1 | CVE-2026-42211 / GHSA-49rj-9fvp-4h2h | 8.1 (v3.1) | React Router's vendored turbo-stream v2 allows arbitrary constructor invocation via TYPE_ERROR deserialization leading to Unauth RCE | Fixed in PR #178 |
| 19 | timesheet-app | `frontend` › react-router >=7.0.0 <=7.11.0 | CVE-2026-22029 / GHSA-2w69-qvjg-hvjx | 8.0 (v3.1) | React Router vulnerable to XSS via Open Redirects | Fixed in PR #178 |
| 20 | timesheet-app | `frontend` › react-router >=7.7.0 <7.13.2 | CVE-2026-33245 / GHSA-8646-j5j9-6r62 | 8.0 (v3.1) | React Router vulnerable to XSS in unstable RSC redirect handling via javascript: redirect targets | Fixed in PR #178 |
| 21 | timesheet-app | `backend` › ip-address <=10.3.0 | CVE-2026-69192 / GHSA-mwp4-54f8-5fhr | 7.7 (v4.0) | ip-address: Address4 decodes leading-zero octets as decimal while resolvers decode them as octal, allowing SSRF and trust-boundary bypass | Fixed in PR #178 |
| 22 | timesheet-app | `backend` › body-parser <1.20.9 | CVE-2026-111181 / GHSA-27r3-jxmh-p828 | 7.5 (v3.1) | body-parser vulnerable to Denial of Service via trailing bytes after a compressed request body | Fixed in PR #178 |
| 23 | timesheet-app | `backend` › brace-expansion <1.1.17 | CVE-2026-14257 / GHSA-mh99-v99m-4gvg | 7.5 (v3.1) | brace-expansion: DoS via unbounded expansion length causing an out-of-memory process crash | Fixed in PR #178 |
| 24 | timesheet-app | `backend` › brace-expansion <1.1.18 | CVE-2026-69152 / GHSA-rgw5-rvv9-x895 | 7.5 (v3.1) | brace-expansion: DoS via unbounded intermediate arrays, bypassing the CVE-2026-14257 mitigation | Fixed in PR #178 |
| 25 | timesheet-app | `backend` › brace-expansion <1.1.19 | CVE-2026-102276 / GHSA-6j4f-fj2g-mc7p | 7.5 (v3.1) | brace-expansion: DoS via uncontrolled recursion in parseCommaParts causing stack exhaustion | Fixed in PR #178 |
| 26 | timesheet-app | `backend` › brace-expansion <1.1.20 | CVE-2026-102278 / GHSA-qhr7-859c-m2p7 | 7.5 (v3.1) | brace-expansion: DoS via uncontrolled recursion on nested brace groups causing stack exhaustion | Fixed in PR #178 |
| 27 | timesheet-app | `backend` › browserslist <=4.28.6 | CVE-2026-73088 / GHSA-73wf-gq98-2v4g | 7.5 (v3.1) | Browserslist: Uncaught crash / prototype write via untrusted browserslist-stats.json custom stats (normalizeStats) | Fixed in PR #178 |
| 28 | timesheet-app | `backend` › browserslist <=4.28.6 | CVE-2026-73089 / GHSA-c83g-rgw3-j3cx | 7.5 (v3.1) | Browserslist: Unbounded memory growth (no cache eviction) via distinct query results, leading to eventual OOM | Fixed in PR #178 |
| 29 | timesheet-app | `backend` › form-data >=4.0.0 <4.0.6 | CVE-2026-12143 / GHSA-hmw2-7cc7-3qxx | 7.5 (v3.1) | form-data: CRLF injection in form-data via unescaped multipart field names and filenames | Fixed in PR #178 |
| 30 | timesheet-app | `backend` › joi >=17.1.1 <17.13.9 (direct) | CVE-2026-118772 / GHSA-4528-x5fx-h6hg | 7.5 (v3.1) | joi: quadratic-time split in `string().email({ multiple: true })` allows denial of service | Fixed in PR #178 |
| 31 | timesheet-app | `backend` › joi >=17.2.0 <17.13.7 (direct) | CVE-2026-92599 / GHSA-6h2x-m376-mqjq | 7.5 (v3.1) | joi: Quadratic regular-expression backtracking in `Joi.string().isoDate()` | Fixed in PR #178 |
| 32 | timesheet-app | `backend` › js-yaml >=3.0.0 <3.15.0 | CVE-2026-59869 / GHSA-52cp-r559-cp3m | 7.5 (v3.1) | js-yaml: YAML merge-key chains can force quadratic CPU consumption | Fixed in PR #178 |
| 33 | timesheet-app | `backend` › js-yaml >=3.0.0 <3.15.1 | GHSA-5p4m-2wfm-xmqj | 7.5 (v3.1) | JS-YAML: Quadratic CPU consumption in !!omap resolution (3.x and 4.x) — CVE-2026-59870 fix not backported | Fixed in PR #178 |
| 34 | timesheet-app | `backend` › js-yaml >=3.0.0 <3.15.2 | CVE-2026-84375 / GHSA-2883-xcg3-v3hh | 7.5 (v3.1) | js-yaml: maxTotalMergeKeys does not limit CPU use for empty merge sources | Fixed in PR #178 |
| 35 | timesheet-app | `backend` › jws <3.2.3 | CVE-2025-65945 / GHSA-869p-cjfg-cm3x | 7.5 (v3.1) | auth0/node-jws Improperly Verifies HMAC Signature | Fixed in PR #178 |
| 36 | timesheet-app | `backend` › minimatch <3.1.3 | CVE-2026-27903 / GHSA-7r86-cg39-jmmj | 7.5 (v3.1) | minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments | Fixed in PR #178 |
| 37 | timesheet-app | `backend` › minimatch <3.1.4 | CVE-2026-27904 / GHSA-23c5-xmqv-rm74 | 7.5 (v3.1) | minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions | Fixed in PR #178 |
| 38 | timesheet-app | `backend` › path-to-regexp <0.1.13 | CVE-2026-4867 / GHSA-37ch-88jc-xwx2 | 7.5 (v3.1) | path-to-regexp vulnerable to Regular Expression Denial of Service via multiple route parameters | Fixed in PR #178 |
| 39 | timesheet-app | `backend` › picomatch <2.3.2 | CVE-2026-33671 / GHSA-c2c7-rcm5-vvqj | 7.5 (v3.1) | Picomatch has a ReDoS vulnerability via extglob quantifiers | Fixed in PR #178 |
| 40 | timesheet-app | `backend` › tar <=7.5.17 | CVE-2026-59874 / GHSA-8x88-c5mf-7j5w | 7.5 (v3.1) | node-tar: Negative tar entry size causes infinite loop in archive replace | Fixed in PR #178 |
| 41 | timesheet-app | `backend` › tar <=7.5.20 | CVE-2026-73566 / GHSA-r292-9mhp-454m | 7.5 (v3.1) | node-tar: Uncontrolled recursion in mapHas/filesFilter allows uncatchable stack-overflow DoS via crafted long-path tar with member selection | Fixed in PR #178 |
| 42 | timesheet-app | `frontend` › axios >=1.0.0 <1.16.0 (direct) | CVE-2026-44486 / GHSA-j5f8-grm9-p9fc | 7.5 (v3.1) | Axios: Proxy-Authorization header leaks to redirect target when proxy is re-evaluated to direct connection | Fixed in PR #178 |
| 43 | timesheet-app | `frontend` › axios >=1.0.0 <1.16.0 (direct) | CVE-2026-44496 / GHSA-hfxv-24rg-xrqf | 7.5 (v3.1) | Axios: Regular Expression Denial of Service (ReDoS) via Cookie Name Injection | Fixed in PR #178 |
| 44 | timesheet-app | `frontend` › axios >=1.0.0 <=1.13.4 (direct) | CVE-2026-25639 / GHSA-43fc-jf86-j433 | 7.5 (v3.1) | Axios is Vulnerable to Denial of Service via __proto__ Key in mergeConfig | Fixed in PR #178 |
| 45 | timesheet-app | `frontend` › axios >=1.7.0 <1.16.0 (direct) | CVE-2026-44488 / GHSA-777c-7fjr-54vf | 7.5 (v3.1) | Allocation of Resources Without Limits or Throttling in Axios | Fixed in PR #178 |
| 46 | timesheet-app | `frontend` › brace-expansion <1.1.17 | CVE-2026-14257 / GHSA-mh99-v99m-4gvg | 7.5 (v3.1) | brace-expansion: DoS via unbounded expansion length causing an out-of-memory process crash | Fixed in PR #178 |
| 47 | timesheet-app | `frontend` › brace-expansion <1.1.19 | CVE-2026-102276 / GHSA-6j4f-fj2g-mc7p | 7.5 (v3.1) | brace-expansion: DoS via uncontrolled recursion in parseCommaParts causing stack exhaustion | Fixed in PR #178 |
| 48 | timesheet-app | `frontend` › brace-expansion <1.1.20 | CVE-2026-102278 / GHSA-qhr7-859c-m2p7 | 7.5 (v3.1) | brace-expansion: DoS via uncontrolled recursion on nested brace groups causing stack exhaustion | Fixed in PR #178 |
| 49 | timesheet-app | `frontend` › brace-expansion >=2.0.0 <2.1.4 | CVE-2026-69152 / GHSA-rgw5-rvv9-x895 | 7.5 (v3.1) | brace-expansion: DoS via unbounded intermediate arrays, bypassing the CVE-2026-14257 mitigation | Fixed in PR #178 |
| 50 | timesheet-app | `frontend` › browserslist <=4.28.6 | CVE-2026-73088 / GHSA-73wf-gq98-2v4g | 7.5 (v3.1) | Browserslist: Uncaught crash / prototype write via untrusted browserslist-stats.json custom stats (normalizeStats) | Fixed in PR #178 |
| 51 | timesheet-app | `frontend` › browserslist <=4.28.6 | CVE-2026-73089 / GHSA-c83g-rgw3-j3cx | 7.5 (v3.1) | Browserslist: Unbounded memory growth (no cache eviction) via distinct query results, leading to eventual OOM | Fixed in PR #178 |
| 52 | timesheet-app | `frontend` › flatted <3.4.0 | CVE-2026-32141 / GHSA-25h7-pfq9-p65f | 7.5 (v3.1) | flatted vulnerable to unbounded recursion DoS in parse() revive phase | Fixed in PR #178 |
| 53 | timesheet-app | `frontend` › form-data >=4.0.0 <4.0.6 | CVE-2026-12143 / GHSA-hmw2-7cc7-3qxx | 7.5 (v3.1) | form-data: CRLF injection in form-data via unescaped multipart field names and filenames | Fixed in PR #178 |
| 54 | timesheet-app | `frontend` › js-yaml >=4.0.0 <4.3.0 | CVE-2026-59869 / GHSA-52cp-r559-cp3m | 7.5 (v3.1) | js-yaml: YAML merge-key chains can force quadratic CPU consumption | Fixed in PR #178 |
| 55 | timesheet-app | `frontend` › js-yaml >=4.0.0 <4.3.1 | GHSA-5p4m-2wfm-xmqj | 7.5 (v3.1) | JS-YAML: Quadratic CPU consumption in !!omap resolution (3.x and 4.x) — CVE-2026-59870 fix not backported | Fixed in PR #178 |
| 56 | timesheet-app | `frontend` › js-yaml >=4.0.0 <4.3.2 | CVE-2026-84375 / GHSA-2883-xcg3-v3hh | 7.5 (v3.1) | js-yaml: maxTotalMergeKeys does not limit CPU use for empty merge sources | Fixed in PR #178 |
| 57 | timesheet-app | `frontend` › minimatch <3.1.3 | CVE-2026-27903 / GHSA-7r86-cg39-jmmj | 7.5 (v3.1) | minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments | Fixed in PR #178 |
| 58 | timesheet-app | `frontend` › minimatch <3.1.4 | CVE-2026-27904 / GHSA-23c5-xmqv-rm74 | 7.5 (v3.1) | minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions | Fixed in PR #178 |
| 59 | timesheet-app | `frontend` › picomatch >=4.0.0 <4.0.4 | CVE-2026-33671 / GHSA-c2c7-rcm5-vvqj | 7.5 (v3.1) | Picomatch has a ReDoS vulnerability via extglob quantifiers | Fixed in PR #178 |
| 60 | timesheet-app | `frontend` › postcss <=8.5.11 | CVE-2026-45623 / GHSA-6g55-p6wh-862q | 7.5 (v3.1) | PostCSS: Arbitrary file read and information disclosure via attacker-controlled sourceMappingURL in CSS comments | Fixed in PR #178 |
| 61 | timesheet-app | `frontend` › postcss <=8.5.17 | CVE-2026-73646 / GHSA-r28c-9q8g-f849 | 7.5 (v3.1) | PostCSS: Path Traversal in Previous Source Map Auto-Loading (sourceMappingURL) leads to Arbitrary .map File Disclosure | Fixed in PR #178 |
| 62 | timesheet-app | `frontend` › react-router >=7.0.0 <7.14.0 | CVE-2026-34077 / GHSA-rxv8-25v2-qmq8 | 7.5 (v3.1) | React Router vulnerable to Denial of Service via reflected user input in single-fetch | Fixed in PR #178 |
| 63 | timesheet-app | `frontend` › react-router >=7.0.0 <7.15.0 | CVE-2026-42342 / GHSA-8x6r-g9mw-2r78 | 7.5 (v3.1) | React Router vulnerable to DoS via unbounded path expansion in __manifest endpoint | Fixed in PR #178 |
| 64 | timesheet-app | `frontend` › react-router >=7.0.0 <7.18.5 | CVE-2026-139995 / GHSA-2rq8-3rm6-2w8f | 7.5 (v3.1) | React Router: Unauthenticated denial of service via unbounded route-manifest path expansion during SSR document rendering | Fixed in PR #178 |
| 65 | timesheet-app | `frontend` › source-map-js >=1.0.0 <1.2.2 | CVE-2026-93749 / GHSA-68fv-2mgg-jv7q | 7.5 (v3.1) | source-map-js allows event-loop denial of service through indexed source-map section offsets | Fixed in PR #178 |
| 66 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.6 (direct) | CVE-2026-112942 / GHSA-587h-7wmj-h5pm | 7.5 (v4.0) | launch-editor: `fs.existsSync()` existence check can be bypassed on Windows | Fixed in PR #178 |
| 67 | timesheet-app | `frontend` › zod <4.6.6 | CVE-2023-54404 / GHSA-mrhx-c7xc-m3w5 | 7.5 (v3.1) | Zod can exhaust memory while validating oversized constrained collections | Fixed in PR #178 |
| 68 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42033 / GHSA-pf86-5x62-jrwf | 7.4 (v3.1) | Axios: Prototype Pollution Gadgets - Response Tampering, Data Exfiltration, and Request Hijacking | Fixed in PR #178 |
| 69 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42035 / GHSA-6chq-wfr3-2hj9 | 7.4 (v3.1) | Axios: Header Injection via Prototype Pollution | Fixed in PR #178 |
| 70 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.2 (direct) | CVE-2026-42264 / GHSA-q8qp-cvcw-x6jj | 7.4 (v3.1) | Axios has prototype pollution read-side gadgets in HTTP adapter that allow credential injection and request hijacking | Fixed in PR #178 |
| 71 | timesheet-app | `frontend` › nanoid <3.3.12 | CVE-2026-73086 / GHSA-xwg4-73v4-xw9w | 7.4 (v3.1) | nanoid: Integer Overflow or Wraparound | Fixed in PR #178 |
| 72 | timesheet-app | `frontend` › react-router >=7.0.0 <7.18.5 | CVE-2026-139996 / GHSA-qhgm-jj2j-75wj | 7.4 (v3.1) | React Router: Prototype Pollution via Vendored turbo-stream Deserializer | Fixed in PR #178 |
| 73 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140236 / GHSA-qv2w-fc3h-pm27 | 7.2 (v4.0) | node-tar: Archive framing differential from PAX size still being applied to GNU/PAX meta entries via ReadEntry and related size/precedence inconsistencies | Open (residual) |
| 74 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140238 / GHSA-mpg7-vg3p-wc3m | 7.2 (v4.0) | node-tar: Newline injection in PAX extended-header records enables entry-attribute forgery (path overwrite → npm postinstall RCE on Windows) | Open (residual) |
| 75 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140239 / GHSA-ffhw-4r4q-5cwv | 7.2 (v4.0) | node-tar: Global PAX extended header injects attacker-controlled linkpath into tar.Parser entries, bypassing strict-mode validation | Open (residual) |
| 76 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140244 / GHSA-mhqm-9wj8-w7r4 | 7.2 (v4.0) | node-tar: Symlink containment bypass via nested symlink + '..' (lexical linkpath check) | Open (residual) |
| 77 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140246 / GHSA-hqgx-p3r3-2cfg | 7.2 (v4.0) | node-tar: SymbolicLink extraction escapes the extraction directory on non-Windows hosts via a backslash separator differential | Open (residual) |
| 78 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140247 / GHSA-gvrf-jx37-rjv5 | 7.2 (v4.0) | node-tar: Symlink linkpath escape check is lexical: '..' after an in-archive symlink creates symlinks outside the extraction directory | Open (residual) |
| 79 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42043 / GHSA-pmwg-cvhr-8vh7 | 7.2 (v3.1) | Axios: Incomplete Fix for CVE-2025-62718 — NO_PROXY Protection Bypassed via RFC 1122 Loopback Subnet (127.0.0.0/8) in Axios 1.15.0 | Fixed in PR #178 |
| 80 | timesheet-app | `backend` › tar <7.5.8 | CVE-2026-26960 / GHSA-83g3-92jg-28cx | 7.1 (v3.1) | Arbitrary File Read/Write via Hardlink Target Escape Through Symlink Chain in node-tar Extraction | Fixed in PR #178 |
| 81 | timesheet-app | `backend` › tar <8.0.0 | CVE-2026-140234 / GHSA-wpwg-r92p-fjjh | 7.1 (v4.0) | node-tar: Incomplete NUL-byte truncation in ustar, GNU, and PAX names causes name differentials and async crashes | Open (residual) |
| 82 | timesheet-app | `backend` › tar <8.0.2 | CVE-2026-140240 / GHSA-7c32-79xj-j3jp | 7.1 (v4.0) | node-tar: A small archive exhausts memory or CPU through path-reservation bookkeeping | Open (residual) |
| 83 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.2 (direct) | CVE-2026-44495 / GHSA-3g43-6gmg-66jw | 7.0 (v3.1) | axios Vulnerable to Credential Theft and Response Hijacking via Prototype Pollution Gadget in Config Merge | Fixed in PR #178 |
| 84 | timesheet-app | `frontend` › axios >=1.13.0 <1.20.0 (direct) | CVE-2026-101898 / GHSA-3pq3-5fj3-cg6v | 7.0 (v4.0) | Axios: HTTP/2 adapter bypasses configured DNS lookup and proxy controls | Fixed in PR #178 |
| 85 | timesheet-app | `frontend` › nanoid <3.3.16 | CVE-2026-67214 / GHSA-28wg-ghj8-5hjv | 5.9 (v3.1) | nanoid: non-secure generators can loop indefinitely with negative size | Fixed in PR #178 |
| 86 | timesheet-app | `frontend` › nanoid <3.3.18 | CVE-2026-67213 / GHSA-2v37-7h3g-55p8 | 5.9 (v3.1) | nanoid: custom generators can loop indefinitely when size is zero | Fixed in PR #178 |
| 87 | timesheet-app | `backend` › brace-expansion <1.1.16 | CVE-2026-13149 / GHSA-3jxr-9vmj-r5cp | 5.3 (v3.1) | brace-expansion: DoS via exponential-time expansion of consecutive non-expanding {} groups | Fixed in PR #178 |
| 88 | timesheet-app | `frontend` › brace-expansion >=2.0.0 <2.1.2 | CVE-2026-13149 / GHSA-3jxr-9vmj-r5cp | 5.3 (v3.1) | brace-expansion: DoS via exponential-time expansion of consecutive non-expanding {} groups | Fixed in PR #178 |

## MEDIUM (72)

| # | Repo | Dependency / file | CVE / rule ID | CVSS | Summary | Status |
|---|---|---|---|---|---|---|
| 1 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42039 / GHSA-62hf-57xw-28j9 | 7.5 (v3.1) | Axios: unbounded recursion in toFormData causes DoS via deeply nested request data | Fixed in PR #178 |
| 2 | timesheet-app | `backend` › tar <=7.5.15 | CVE-2026-53655 / GHSA-vmf3-w455-68vh | 6.9 (v4.0) | node-tar applies PAX size override to intermediary GNU long-name/long-link headers, causing tar parser interpretation differential (file smuggling) | Fixed in PR #178 |
| 3 | timesheet-app | `frontend` › axios >=1.0.0 <1.20.0 (direct) | CVE-2026-101902 / GHSA-9fr6-4gfg-395g | 6.9 (v4.0) | Axios: Prototype-Pollution Gadget in the Default Instance Allows Inherited Object.prototype.method to Override HTTP Method | Fixed in PR #178 |
| 4 | timesheet-app | `frontend` › axios >=1.0.0 <1.20.0 (direct) | CVE-2026-101904 / GHSA-j8rh-479h-cp32 | 6.9 (v4.0) | Axios: Header Injection via Inherited headers After Minimal Interceptor | Fixed in PR #178 |
| 5 | timesheet-app | `frontend` › axios >=1.12.0 <1.20.0 (direct) | CVE-2026-101900 / GHSA-4hqw-qxg8-jxx2 | 6.9 (v4.0) | Axios: Fetch Adapter Header Injection via Inherited FormData getHeaders | Fixed in PR #178 |
| 6 | timesheet-app | `frontend` › axios >=1.7.0 <1.20.0 (direct) | CVE-2026-101908 / GHSA-vh66-26gq-q6x8 | 6.9 (v4.0) | Axios: Prototype pollution gadget in fetch adapter can alter outbound requests | Fixed in PR #178 |
| 7 | timesheet-app | `frontend` › follow-redirects <=1.15.11 | CVE-2026-40895 / GHSA-r4q5-vmmm-2653 | 6.9 (v4.0) | follow-redirects leaks Custom Authentication Headers to Cross-Domain Redirect Targets | Fixed in PR #178 |
| 8 | timesheet-app | `frontend` › minimatch >=7.0.0 <11.0.1 | CVE-2026-118764 / GHSA-g3hv-75wg-m249 | 6.9 (v4.0) | minimatch has potential denial of service via globparts amplification | Fixed in PR #178 |
| 9 | timesheet-app | `frontend` › react-router >=7.9.6 <=7.12.0 | CVE-2026-53668 / GHSA-jjmj-jmhj-qwj2 | 6.9 (v3.1) | React Router: Open redirect leading to XSS | Fixed in PR #178 |
| 10 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.4 (direct) | CVE-2026-53571 / GHSA-fx2h-pf6j-xcff | 6.9 (v4.0) | vite: `server.fs.deny` bypass on Windows alternate paths | Fixed in PR #178 |
| 11 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42038 / GHSA-m7pr-hjqh-92cm | 6.8 (v3.1) | Axios: no_proxy bypass via IP alias allows SSRF | Fixed in PR #178 |
| 12 | timesheet-app | `backend` › baseline-browser-mapping >=2.0.0 <2.11.0 | CVE-2026-45819 / GHSA-w5vr-8v7q-w6rv | 6.6 (v4.0) | baseline-browser-mapping process termination on invalid input causes denial of service | Fixed in PR #178 |
| 13 | timesheet-app | `frontend` › baseline-browser-mapping >=2.0.0 <2.11.0 | CVE-2026-45819 / GHSA-w5vr-8v7q-w6rv | 6.6 (v4.0) | baseline-browser-mapping process termination on invalid input causes denial of service | Fixed in PR #178 |
| 14 | timesheet-app | `frontend` › react-router >=7.0.0 <7.14.1 | CVE-2026-40181 / GHSA-2j2x-hqr9-3h42 | 6.6 (v4.0) | React Router's same-origin redirect with path starting // causes open redirect via protocol-relative URL reinterpretation | Fixed in PR #178 |
| 15 | timesheet-app | `backend` › brace-expansion <1.1.13 | CVE-2026-33750 / GHSA-f886-m6hf-6m8v | 6.5 (v3.1) | brace-expansion: Zero-step sequence causes process hang and memory exhaustion | Fixed in PR #178 |
| 16 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.2 (direct) | CVE-2026-42044 / GHSA-3w6x-2g7m-8v23 | 6.5 (v3.1) | Axios: Invisible JSON Response Tampering via Prototype Pollution Gadget in `parseReviver` | Fixed in PR #178 |
| 17 | timesheet-app | `frontend` › brace-expansion <1.1.13 | CVE-2026-33750 / GHSA-f886-m6hf-6m8v | 6.5 (v3.1) | brace-expansion: Zero-step sequence causes process hang and memory exhaustion | Fixed in PR #178 |
| 18 | timesheet-app | `frontend` › react-router >=7.0.0 <=7.11.0 | CVE-2026-22030 / GHSA-h5cw-625j-3rxh | 6.5 (v3.1) | React Router has CSRF issue in Action/Server Action Request Processing | Fixed in PR #178 |
| 19 | timesheet-app | `backend` › ip-address <=10.5.0 | CVE-2026-101913 / GHSA-rpw4-54j3-4h4q | 6.3 (v4.0) | ip-address: Address6.isLinkLocal() recognizes fe80::/64 rather than fe80::/10, allowing SSRF and trust-boundary bypass to on-link hosts | Fixed in PR #178 |
| 20 | timesheet-app | `backend` › ip-address <=10.7.0 | CVE-2026-101911 / GHSA-h3mg-xc3c-68pw | 6.3 (v4.0) | ip-address: Address6 builds a parse diagnostic proportional to the input with no length bound, allowing a single long string to stall or crash the process | Fixed in PR #178 |
| 21 | timesheet-app | `backend` › ip-address <=10.7.0 | CVE-2026-101912 / GHSA-j6r3-76f7-8jcv | 6.3 (v4.0) | ip-address: isInSubnet() and isHostInSubnet() compare addresses of different families as if they shared an address space, allowing an allowlist check to admit an address outside its range | Fixed in PR #178 |
| 22 | timesheet-app | `backend` › ip-address <=10.7.3 | CVE-2026-111997 / GHSA-rxp7-6hxx-x8q5 | 6.3 (v4.0) | ip-address: Address6 matches a zone identifier in quadratic time ahead of its length limit, allowing a single long string to stall the process | Fixed in PR #178 |
| 23 | timesheet-app | `frontend` › axios >=1.0.0 <1.18.0 (direct) | CVE-2026-67312 / GHSA-pmv8-rq9r-6j72 | 6.3 (v4.0) | Axios: Deep formToJSON Key Recursion Can Cause Denial of Service | Fixed in PR #178 |
| 24 | timesheet-app | `frontend` › axios >=1.0.0 <1.18.0 (direct) | CVE-2026-67313 / GHSA-42h9-826w-cgv3 | 6.3 (v4.0) | Axios: Excessive recursion in formDataToJSON can cause denial of service | Fixed in PR #178 |
| 25 | timesheet-app | `frontend` › axios >=1.0.0 <1.18.0 (direct) | CVE-2026-67316 / GHSA-mmx7-hfxf-jppx | 6.3 (v4.0) | Axios: Prototype pollution gadgets can alter axios request construction | Fixed in PR #178 |
| 26 | timesheet-app | `frontend` › axios >=1.0.0 <1.18.0 (direct) | CVE-2026-67319 / GHSA-7q8q-rj6j-mhjq | 6.3 (v4.0) | Axios: Nested axios option objects can consume polluted prototype values | Fixed in PR #178 |
| 27 | timesheet-app | `frontend` › axios >=1.13.0 <1.18.0 (direct) | CVE-2026-67318 / GHSA-mwf2-3pr3-8698 | 6.3 (v4.0) | Axios: HTTP/2 streamed uploads bypass `maxBodyLength` | Fixed in PR #178 |
| 28 | timesheet-app | `frontend` › axios >=1.7.0 <1.18.0 (direct) | CVE-2026-67317 / GHSA-jqh4-m9w3-8hp9 | 6.3 (v4.0) | Axios: Fetch adapter `ReadableStream` uploads bypass `maxBodyLength` | Fixed in PR #178 |
| 29 | timesheet-app | `frontend` › postcss <=8.5.22 | CVE-2026-69153 / GHSA-fxqj-rqcc-2cmp | 6.3 (v4.0) | PostCSS: incomplete fix of GHSA-6g55-p6wh-862q — attacker-controlled sourceMappingURL reads arbitrary .map files when `from` is unset | Fixed in PR #178 |
| 30 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.1 (direct) | CVE-2026-39365 / GHSA-4w7w-66w2-5vf9 | 6.3 (v4.0) | Vite Vulnerable to Path Traversal in Optimized Deps `.map` Handling | Fixed in PR #178 |
| 31 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.6 (direct) | CVE-2026-112943 / GHSA-698v-4r3x-3vcv | 6.3 (v4.0) | launch-editor: escapeCmdArgs() omits % escaping on Windows | Fixed in PR #178 |
| 32 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.6 (direct) | CVE-2026-112944 / GHSA-r825-w8mm-5pxw | 6.3 (v4.0) | launch-editor: Editor CLI flag misinterpretation causing arbitrary command execution for some editors | Fixed in PR #178 |
| 33 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.6 (direct) | CVE-2026-112946 / GHSA-rq7h-c2jc-7f22 | 6.3 (v4.0) | Vite: Files outside `server.fs.allow` could be served when project paths match system paths on non-Windows machine | Fixed in PR #178 |
| 34 | timesheet-app | `frontend` › postcss <8.5.10 | CVE-2026-41305 / GHSA-qx2v-qp2m-jg93 | 6.1 (v3.1) | PostCSS has XSS via Unescaped </style> in its CSS Stringify Output | Fixed in PR #178 |
| 35 | timesheet-app | `frontend` › react-router >=6.4.0 <7.18.0 | CVE-2026-53666 / GHSA-337j-9hxr-rhxg | 6.1 (v3.1) | React Router: Arbitrary Constructor Injection via deserializeErrors() in React Router SSR Hydration | Fixed in PR #178 |
| 36 | timesheet-app | `frontend` › @humanfs/node <0.16.8 | GHSA-p498-v437-472g | 5.7 (v4.0) | humanfs: Recursive copy follows symlinked files and copies data from outside the source tree | Fixed in PR #178 |
| 37 | timesheet-app | `frontend` › ajv <6.14.0 | CVE-2025-69873 / GHSA-2g4f-4pwh-qvx6 | 5.5 (v4.0) | ajv has ReDoS when using `$data` option | Fixed in PR #178 |
| 38 | timesheet-app | `frontend` › vite >=7.0.0 <=7.3.4 (direct) | CVE-2026-53632 / GHSA-v6wh-96g9-6wx3 | 5.5 (v4.0) | launch-editor: NTLMv2 hash disclosure via UNC path handling on Windows | Fixed in PR #178 |
| 39 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42042 / GHSA-xx6v-rp6x-q39c | 5.4 (v3.1) | Axios: XSRF Token Cross-Origin Leakage via Prototype Pollution Gadget in `withXSRFToken` Boolean Coercion | Fixed in PR #178 |
| 40 | timesheet-app | `frontend` › minimatch >=7.4.0 <=11.0.7 | CVE-2026-140006 / GHSA-c859-jr93-m5j4 | 5.4 (v3.1) | minimatch: minimatch.escape() output matches more or less than the literal input | Fixed in PR #178 |
| 41 | timesheet-app | `frontend` › react-router >=7.5.1 <7.13.2 | CVE-2026-33244 / GHSA-f22v-gfqf-p8f3 | 5.4 (v3.1) | React Router has stored XSS via unescaped Location header in prerendered redirect HTML | Fixed in PR #178 |
| 42 | timesheet-app | `backend` › brace-expansion <1.1.21 | CVE-2026-102277 / GHSA-q2hr-2g5m-vwhr | 5.3 (v3.1) | brace-expansion: Quadratic-time expansion of the `{a},b}` rewrite causes CPU denial of service | Fixed in PR #178 |
| 43 | timesheet-app | `backend` › ip-address <=10.1.0 | CVE-2026-42338 / GHSA-v2v4-37r5-5v8g | 5.3 (v4.0) | ip-address has XSS in Address6 HTML-emitting methods | Fixed in PR #178 |
| 44 | timesheet-app | `backend` › joi <17.13.4 (direct) | CVE-2026-48038 / GHSA-q7cg-457f-vx79 | 5.3 (v3.1) | joi has an uncaught RangeError on deeply nested input through recursive `link()` schemas | Fixed in PR #178 |
| 45 | timesheet-app | `backend` › js-yaml <3.15.0 | CVE-2026-53550 / GHSA-h67p-54hq-rp68 | 5.3 (v3.1) | JS-YAML: Quadratic-complexity DoS in merge key handling via repeated aliases | Fixed in PR #178 |
| 46 | timesheet-app | `backend` › morgan <1.12.0 (direct) | CVE-2026-15603 / GHSA-jxfw-x594-9x9m | 5.3 (v3.1) | morgan vulnerable to Log Forging via unescaped Unicode line separators | Fixed in PR #178 |
| 47 | timesheet-app | `backend` › morgan <1.12.1 (direct) | CVE-2026-87859 / GHSA-9f6g-j8ch-79g4 | 5.3 (v3.1) | morgan vulnerable to Log Injection via unescaped double quote in quoted log fields | Fixed in PR #178 |
| 48 | timesheet-app | `backend` › morgan >=1.2.0 <=1.10.1 (direct) | CVE-2026-5078 / GHSA-4vj7-5mj6-jm8m | 5.3 (v3.1) | morgan vulnerable to Log Forging via unneutralized control characters in :remote-user | Fixed in PR #178 |
| 49 | timesheet-app | `backend` › picomatch <2.3.2 | CVE-2026-33672 / GHSA-3v7f-55p6-f55p | 5.3 (v3.1) | Picomatch: Method Injection in POSIX Character Classes causes incorrect Glob Matching | Fixed in PR #178 |
| 50 | timesheet-app | `backend` › qs >=2.2.5 <6.16.0 | CVE-2026-82417 / GHSA-4mjr-xmp4-gh2g | 5.3 (v3.1) | qs: Denial of Service via Attacker Controlled isBuffer | Fixed in PR #178 |
| 51 | timesheet-app | `backend` › qs >=6.11.1 <=6.15.1 | CVE-2026-8723 / GHSA-q8mj-m7cp-5q26 | 5.3 (v3.1) | qs has a remotely triggerable DoS: qs.stringify crashes with TypeError on null/undefined entries in comma-format arrays when encodeValuesOnly is set | Fixed in PR #178 |
| 52 | timesheet-app | `backend` › qs >=6.7.0 <=6.16.0 | CVE-2026-110816 / GHSA-6pq8-jhm2-2vcw | 5.3 (v3.1) | qs : qs.stringify with arrayFormat 'comma' throws an uncaught TypeError on array elements carrying a non-callable own toString (DoS) | Fixed in PR #178 |
| 53 | timesheet-app | `backend` › tar <=7.5.16 | CVE-2026-59875 / GHSA-gvwx-54wh-qm9j | 5.3 (v3.1) | node-tar: Uncaught Exception DoS via NUL byte in PAX path/linkpath records | Fixed in PR #178 |
| 54 | timesheet-app | `backend` › tar <=7.5.17 | CVE-2026-59871 / GHSA-w8wr-v893-vjvp | 5.3 (v3.1) | node-tar: Process crash via PAX numeric path type confusion | Fixed in PR #178 |
| 55 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42034 / GHSA-5c9x-8gcm-mpgx | 5.3 (v3.1) | Axios' HTTP adapter-streamed uploads bypass maxBodyLength when maxRedirects: 0 | Fixed in PR #178 |
| 56 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42036 / GHSA-vf2m-468p-8v99 | 5.3 (v3.1) | Axios: HTTP adapter streamed responses bypass maxContentLength | Fixed in PR #178 |
| 57 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42037 / GHSA-445q-vr5w-6q77 | 5.3 (v3.1) | Axios: CRLF Injection in multipart/form-data body via unsanitized blob.type in formDataToStream | Fixed in PR #178 |
| 58 | timesheet-app | `frontend` › brace-expansion <1.1.21 | CVE-2026-102277 / GHSA-q2hr-2g5m-vwhr | 5.3 (v3.1) | brace-expansion: Quadratic-time expansion of the `{a},b}` rewrite causes CPU denial of service | Fixed in PR #178 |
| 59 | timesheet-app | `frontend` › js-yaml >=4.0.0 <=4.1.1 | CVE-2026-53550 / GHSA-h67p-54hq-rp68 | 5.3 (v3.1) | JS-YAML: Quadratic-complexity DoS in merge key handling via repeated aliases | Fixed in PR #178 |
| 60 | timesheet-app | `frontend` › picomatch >=4.0.0 <4.0.4 | CVE-2026-33672 / GHSA-3v7f-55p6-f55p | 5.3 (v3.1) | Picomatch: Method Injection in POSIX Character Classes causes incorrect Glob Matching | Fixed in PR #178 |
| 61 | timesheet-app | `frontend` › react-router >=6.4.0 <7.18.3 | CVE-2026-139997 / GHSA-7m2v-44vx-v55w | 5.3 (v4.0) | React Router: Open redirect via tab character in redirect() paths — bypass of the CVE-2026-53669 / CVE-2026-40181 normalization | Fixed in PR #178 |
| 62 | timesheet-app | `frontend` › react-router >=6.0.0 <7.18.0 | CVE-2026-53669 / GHSA-wrjc-x8rr-h8h6 | 5.1 (v4.0) | React Router: Open redirect via backslash in <Link> and useNavigate (CVE-2025-68470 bypass) | Fixed in PR #178 |
| 63 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.0 (direct) | CVE-2025-62718 / GHSA-3p68-rc4w-qgx5 | 4.8 (v3.1) | Axios has a NO_PROXY Hostname Normalization Bypass that Leads to SSRF | Fixed in PR #178 |
| 64 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.0 (direct) | CVE-2026-40175 / GHSA-fvcv-3m26-pcqx | 4.8 (v3.1) | Axios has Unrestricted Cloud Metadata Exfiltration via Header Injection Chain | Fixed in PR #178 |
| 65 | timesheet-app | `frontend` › axios >=1.0.0 <1.15.1 (direct) | CVE-2026-42041 / GHSA-w9j2-pvgh-6h63 | 4.8 (v3.1) | Axios: Authentication Bypass via Prototype Pollution Gadget in `validateStatus` Merge Strategy | Fixed in PR #178 |
| 66 | timesheet-app | `frontend` › axios >=1.0.0 <1.16.0 (direct) | CVE-2026-44490 / GHSA-898c-q2cr-xwhg | 4.8 (v3.1) | axios has DoS & Header Injection via Prototype Pollution Read-Side Gadgets in axios merge functions | Fixed in PR #178 |
| 67 | timesheet-app | `frontend` › yaml >=1.0.0 <1.10.3 | CVE-2026-33532 / GHSA-48c2-rrv3-qjmp | 4.3 (v3.1) | yaml is vulnerable to Stack Overflow via deeply nested YAML collections | Fixed in PR #178 |
| 68 | timesheet-app | `backend` › joi <17.13.8 (direct) | CVE-2026-90771 / GHSA-wr44-6hxh-3jwq | 3.7 (v3.1) | joi messages compilation allows prototype replacement through __proto__ error codes | Fixed in PR #178 |
| 69 | timesheet-app | `backend` › qs <6.14.1 | CVE-2025-15284 / GHSA-6rw7-vpxm-498p | 3.7 (v3.1) | qs's arrayLimit bypass in its bracket notation allows DoS via memory exhaustion | Fixed in PR #178 |
| 70 | timesheet-app | `backend/src/routes/reports.js:111` | security/detect-non-literal-fs-filename (CWE-22) | n/a (lint rule) | Found existsSync from package "fs" with non literal argument at index 0 | Open (accepted, internal paths) |
| 71 | timesheet-app | `backend/src/routes/reports.js:112` | security/detect-non-literal-fs-filename (CWE-22) | n/a (lint rule) | Found mkdirSync from package "fs" with non literal argument at index 0 | Open (accepted, internal paths) |
| 72 | timesheet-app | `backend/src/routes/reports.js:133` | security/detect-non-literal-fs-filename (CWE-22) | n/a (lint rule) | Found unlink from package "fs" with non literal argument at index 0 | Open (accepted, internal paths) |
