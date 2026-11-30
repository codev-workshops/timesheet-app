# Security

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the maintainers (for example via a GitHub private security advisory) rather than in a public issue.

## Known limitation: header-based authentication

The backend does **not** authenticate users. `backend/src/middleware/auth.js` trusts the `x-user-email` request header as the caller's identity:

- The header is self-asserted; no password, token or session is checked, so any client can act as any user by sending their email address.
- Unknown emails are created as new users on first use, both in the middleware and in `POST /api/auth/login`.

Per-user data isolation (`user_email = ?` scoping) therefore only separates honest clients; it is not an access-control boundary. Do not expose this service to untrusted networks or store sensitive data in it until this is fixed.

### Stopgap

`POST /api/auth/login` has a dedicated rate limit of 20 requests per 15 minutes per IP (on top of the global 100 requests per 15 minutes) to slow down account enumeration and bulk auto-creation.

### Planned fix

Replace header-based identity with real authentication: verify a credential at login (password, magic link or SSO), issue a signed session cookie or JWT, verify it in `authenticateUser`, and stop auto-creating accounts from unauthenticated requests.

## Automated checks

| Check | Where |
|---|---|
| `npm audit` (frontend and backend) | `.github/workflows/pr-checks.yml` |
| Trivy filesystem and Docker image scan | `.github/workflows/pr-checks.yml` |
| CodeQL (JavaScript) | `.github/workflows/codeql.yml` |
| gitleaks secret scan | `.github/workflows/secret-scan.yml` |
| Dependabot updates (npm, GitHub Actions) | `.github/dependabot.yml` |
| SonarCloud SAST with Devin auto-remediation | `.github/workflows/sast-scan.yml` |
