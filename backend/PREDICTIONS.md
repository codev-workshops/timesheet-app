# Express Duration Prediction Proxy (COD-12)

Same-origin Express adapter for `POST /api/predictions/duration` forwarding to the private COD-11 ML serving endpoint (`POST /predict`). **Synthetic development and QE only; disabled by default and no real tenant inference or production exposure.**

## Browser / Private Adapter

- **Mount point:** Mounted in both `backend/src/server.js` and `docker/overrides/server.js` after Helmet/CORS and **before** the global 100 req/15 min IP limiter, `morgan('combined')`, and global 10 MB body parsers. Requests to `/api/predictions/duration` always terminate inside the dedicated handler and never reach the generic `errorHandler` or global URL logger.
- **Browser request (`POST /api/predictions/duration`):**
  - `Content-Type: application/json` (optional `charset`), max 16 KiB streaming body (including chunked bodies without `Content-Length`), no query string.
  - Strict Joi schema (`predictionDurationSchema`, no coercion, no extra keys):
    - `description`: required string, trimmed to 1–1000 characters.
    - `clientId`: optional positive safe integer (`null` / omitted = absent). When supplied, verified against `SELECT id FROM clients WHERE id = ? AND user_email = ?` using the verified caller identity; foreign and nonexistent clients both return `404 {"error":"Client not found"}`.
    - `date`: optional real calendar date `YYYY-MM-DD` (`null` / omitted = absent; passed byte-for-byte unchanged, omitted from private body when absent).
- **Private request (`POST ${ML_SERVICE_URL}/predict`):**
  - Exact body `{ description, client_id?, date? }` with trimmed `description`; no browser headers or credentials forwarded; redirects disabled (`redirect: 'manual'`), single attempt (no retries).
  - Per-call HS256 `Authorization: Bearer <JWT>` signed with `ML_SERVICE_JWT_SECRET`: `sub` = verified lowercase email, `aud = "timesheet-ml"`, `iss = "timesheet-backend"`, `iat`, `exp = iat + 60`, and `cid` only when the identical `client_id` passed ownership verification.
- **Browser response (`200`):**
  - Strict validation of all six COD-11 fields (`predicted_hours`, `lower`, `upper` in 0.25-hour steps within `0.25..24` with `lower <= predicted_hours <= upper`; `interval_level === 0.9`; `confidence === null`; nonblank `model_version`).
  - Mapped to `{ predictedHours, lowerHours, upperHours, intervalLevel, confidence, modelVersion }`.
  - No persistence or prediction caching.

## Identity Mechanism (Open Question)

The browser identity mechanism (signed app session/token vs. authenticated gateway stripping/replacing caller headers) remains an open backend/security decision. `x-user-email` alone never authenticates this route. Until agreed, the route stays disabled outside isolated synthetic harnesses that inject an in-process `identityVerifier` into `createPredictionsHandler`.

## Configuration Defaults & COD-20 Rate-Limit Knobs

Any missing or invalid configuration fails closed with `503 {"error":"Prediction unavailable"}` before auth, body parsing, client lookup, or ML calls.

| Variable | Default | Notes |
| --- | --- | --- |
| `ML_PREDICTIONS_ENABLED` | off (`false`) | Only exact `true` enables (reused by COD-17). |
| `ML_PREDICTIONS_SYNTHETIC_ALLOWLIST` | — (required) | Comma-separated synthetic fixture emails, trimmed and matched case-insensitively. |
| `ML_SERVICE_URL` | — (required) | Absolute `http://` or `https://` service origin without credentials, path, query, or fragment (e.g. `http://ml-serving:8000`). |
| `ML_SERVICE_JWT_SECRET` | — (required) | At least 32 UTF-8 bytes; never commit real secrets. |
| `ML_SERVICE_TIMEOUT_MS` | `1500` | Positive integer ms covering connection through full body read; aborts on timeout with no retry. |
| `ML_PREDICTION_RATE_LIMIT_IP` | `120` | Positive integer max requests per IP per window (COD-20 overrideable). |
| `ML_PREDICTION_RATE_LIMIT_USER` | `60` | Positive integer max requests per verified user per window (COD-20 overrideable). |
| `ML_PREDICTION_RATE_LIMIT_WINDOW_MS` | `60000` | Positive integer fixed-window duration in ms (COD-20 overrideable). |
| `ML_PREDICTION_TRUSTED_PROXIES` | empty | Optional comma-separated list of trusted reverse-proxy peer IPs. |

### Trusted Proxy Handling

By default, the IP rate limit keys strictly on the direct transport peer (`req.socket.remoteAddress`) and ignores browser-supplied `Forwarded` and `X-Forwarded-For` headers. Only when the direct transport peer matches an entry in `ML_PREDICTION_TRUSTED_PROXIES` (for an approved reverse-proxy deployment that strips/replaces incoming forwarding headers) does the limiter read the proxy-appended `X-Forwarded-For` address. Verified user buckets are keyed solely on verified email and do not depend on IP, client, or description.

## Synthetic Fixture & Smoke Verification (QE01–QE12)

```bash
# Unit, contract, and entry-point suite (QE01-QE10, QE12) + lint
cd backend && npm test && npm run lint

# Real Express -> COD-11 FastAPI smoke against pinned synthetic bundle cod10-01f21ac1f5b4 (QE11)
cd ml && python3 -m venv .venv-serving && .venv-serving/bin/pip install --require-hashes -r serving/requirements.lock
cd ../backend && npm run test:qe11
```

## Privacy & Retention (COD-19)

- Raw task descriptions travel only in the private JSON body to COD-11's scrubber; they are never placed in URLs, cached, persisted, echoed in error responses, or logged.
- Structured telemetry emits only the allowlisted keys: `timestamp`, `requestId`, `route` (fixed label `POST /api/predictions/duration`), `status`, `latencyMs`, and `modelVersion` (when available). No raw/scrubbed text, emails, user/client IDs, tokens, headers, predictions, URLs, or exception details are logged.
- **Retention & sink/trace status:** COD-19 requires access controls and automatic `<= 30`-day retention for any enabled log sink or APM/tracing backend before rollout. The current baseline has no configured external log sink or APM/trace exporter, so sink/trace evidence is **not applicable** until one is configured.
