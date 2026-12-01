# ML serving contract (COD-11) for COD-12 (Express proxy) and COD-14 (frontend)

Private service, reachable only on the internal network at `http://ml-serving:8000`. Synthetic data only;
real-tenant inference needs separate security/privacy and release-owner approval.
`openapi.json` is generated from the app (`python -m timesheet_serving.contract`); a test fails on drift.

## Calling the service (COD-12)

- `POST /predict` with `Content-Type: application/json`, body ≤ 16 KiB:
  `{"description": str (1–1000 chars after trim), "client_id": positive int | null, "date": "YYYY-MM-DD" | null}`.
  Unknown fields (including any identity field) → 400. Missing/null `date` uses the current UTC date.
- `Authorization: Bearer <JWT>`: HS256 signed with `ML_SERVICE_JWT_SECRET`, claims
  `sub` (the user's email), `aud="timesheet-ml"`, `iss="timesheet-backend"`, `iat`, `exp` (lifetime ≤ 60 s),
  optional `cid` (integer). Mint one per call. `client_id` is accepted only when equal to `cid`, otherwise 403.
- Responses: 200 `predict_response.example.json`; errors `error_*.example.json`. Every response carries
  `X-Request-ID` (UUID4); 429 also carries `Retry-After` (integer seconds).
- 503 codes: `model_unavailable`, `tenant_model_unavailable`, `timeout`.

## Resolved PR #162–#165 conflicts

| # | Resolution in this contract | Owner |
| --- | --- | --- |
| C1 | The route is `POST /predict`. `/predict/duration` does not exist (404). | COD-12 |
| C2 | `client_id` is optional. Express sends `client_id` and the JWT `cid` only after its own ownership check. | COD-12 |
| C3 | Every call carries the service JWT above; the service never reads tenant identity from the body or headers such as `x-user-email`. | COD-12 |
| C4 | Express validates the 200 shape (invalid → 503 to the browser), maps upstream 503 → 503, and passes 429 through as 429 with `Retry-After`. Upstream bodies are not forwarded; map by status/code. | COD-12 |
| C5 | Private snake_case `{predicted_hours, lower, upper, interval_level, confidence, model_version}` maps to browser `{predictedHours, lowerHours, upperHours, intervalLevel, confidence: number \| null, modelVersion}`. | COD-12 adapter, COD-14 types |
| C6 | Browser sends camelCase `clientId`; the private API uses `client_id`. One adapter in Express. | COD-12 |
| C8 | `confidence` is always `null`. `lower`/`upper` are a nominal 90% interval (`interval_level=0.9`), shown as a range, never as a confidence percentage. | COD-11, COD-14 |

C7 (analytics fields) is owned by COD-13/16 and is not part of this service.
