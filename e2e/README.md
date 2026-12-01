# Synthetic duration-suggestion checks

Install the backend and frontend dependencies, then run:

```sh
cd e2e
npm ci
npx playwright install chromium
npm run test:e2e
```

Playwright starts a fresh, in-memory backend on port 3001 and Vite on 5173.
It uses reserved example.com accounts, an allowlisted loopback-only identity fixture and browser-stubbed predictions.
Do not run the fixture with real tenant data or use it as production identity.
Set `COD15_SCREENSHOTS=1` to capture the four dialog states in `test-results/`.

For the live COD-20 tests, follow the [synthetic ML runbook](../README.md#run-locally).
Use only the loopback Compose fixture. The ML service is private, the fixture credential is
not application authentication, and traces, videos and screenshots are disabled for the live
suite. Check the HTML report before sharing it and never run the load test alongside Playwright.

The chip shows `Suggested: 2.5h (1.75–3.5h)` and a separate interval label (e.g. `90% range`).
Apply fills Hours once and never prevents a manual override. Create saves a displayed prediction
even without Apply; edit preserves the stored pair unless the current suggestion was applied.
After changing the description, client, or date of an applied suggestion, apply the new suggestion
to include provenance for that save. Loading or unavailable predictions never block manual saves.
