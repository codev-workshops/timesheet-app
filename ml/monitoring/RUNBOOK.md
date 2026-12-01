# TimesheetML synthetic operator runbook

**Synthetic fixtures only.** Never point these jobs at real tenant data or expose the
operator interfaces outside the local harness. Keep the operator store outside the
checkout, permissioned to the operator. Use an injected `TIMESHEET_ML_PSEUDONYM_KEY`
matching the starter bundle, a separate `ML_OPERATOR_TOKEN`, the existing service
JWT secret, and a trusted starting `ML_MODEL_SHA256` from release configuration.
Do not print these environment variables. The browser and Express have no operator
routes, and the proxy JWT is not accepted by the histogram.

## Run the local harness

From `ml/`, install `serving/requirements.lock` in the virtualenv and set
`PYTHONPATH=.:serving`. Set `ML_OPERATOR_STORE` to a private directory outside the
repo. Set `ML_MODEL_ROOT` and `ML_MODEL_DIR` to the trusted starting bundle,
and set its trusted pin in `ML_MODEL_SHA256`.

1. Run `python -m monitoring.releases init` once. The starter bundle is verified
   and copied into the operator store, with its pin in `active.json`.
2. Run `python -m monitoring.releases serve` in a separate operator terminal.
   It starts serving on 127.0.0.1:8000 (`ML_HARNESS_PORT` to override). The
   supervisor restarts the process whenever the selected release changes; the service
   itself never hot-reloads. Check `GET /health` and `GET /model-info` (with the
   existing proxy JWT for the latter) using the COD-11 procedures in
   [the serving README](../serving/README.md).
3. Run `python monitoring/retrain.py --trigger manual`. Optional `--seed` records
   the seed, and `--now` injects an offset-aware clock. For pre-merge schedule
   parity, use `--trigger schedule` and a fixed Monday at 02:00 UTC. GitHub will
   not actually schedule or dispatch this branch-only workflow. The workflow is an
   isolated synthetic harness; COD-17 owns persistent deployment and distribution.
4. A promoted record shows the two pins and versions, candidate dataset hashes and
   seed, holdout bounds and count, and both holdout MAEs in hours (four decimals).
   Check health and model info against the new record. The gate compares unrounded
   MAE, rejects ties or pooled regressions, and caps any tenant regression at 0.05h.
   Independent future holdout dates are not used to fit or calibrate. Saved
   feedback is never used for fitting, model selection or calibration.
5. A rejected run leaves the current model unchanged; inspect its fixed reason.
   A failed run indicates infrastructure/input problems. A candidate not healthy
   within 120 seconds results in `promotion_failed`: the previous selection is
   restored and the supervisor starts it again. Verify the previous version and
   checksum. If it is still unhealthy, check the supervisor, runtime and bundle
   store and restart the supervisor with the unchanged prior selection. Do not
   rewrite the gate record or force-select a failing candidate.
   A journal write failure exits nonzero and restores the pre-operation
   selection for either promotion or rollback. Fix journal storage or
   permissions, then confirm the original served version and checksum
   before retrying. If journal recovery also fails, check the journal
   against the selected release before attempting another operation.
6. Roll back with `python -m monitoring.releases rollback`. It skips rejected or
   failed candidates, switches to the previous promoted bundle, and restarts.
   Verify previous version and checksum via health and model info. The
   `rolled_back` record has the from/to versions and pins; no previous release
   fails closed. Never delete or modify records to simulate a rollback.

## Windows and alerts

For drift and live accuracy, set `ML_MONITOR_DB_PATH` to a marked **synthetic**
SQLite fixture (the accuracy fixture also needs the COD-13 pair columns). Reads
are read-only. Use inclusive `--start YYYY-MM-DD --end YYYY-MM-DD` or omit both
to select the last seven complete UTC days. Point the model root, directory and
pin at the current release in the operator store for drift.

| Signal | Collect and interpret | Alert action |
| --- | --- | --- |
| Serving requests (count), errors (fraction), latency (ms) | `python -m monitoring.events --service "$ML_OPERATOR_STORE/sinks/logs.jsonl" --api "$SANITIZED_PROXY_JSONL" --start 2026-05-04T02:00:00Z --minutes 5`. Two separate streams; 429 and other 4xx are separate; only 5xx enter the error fraction. Latency p50/p95/p99 are nearest-rank. Windows are fixed UTC, start-inclusive and end-exclusive. | Re-run with `--minutes 15`. At 5xx fraction ≥ 0.05 with ≥ 20 requests check health and the loaded bundle; at service p95 ≥ 100 ms check worker saturation, timeouts and recent release changes. Do not include API latency in this service alert. |
| Prediction histogram (hours; count per bucket) | `GET /operator/prediction-histogram` on loopback with bearer `ML_OPERATOR_TOKEN`. Cross-tenant counts for the current fixed five-minute UTC window reset on restart. Under 20 predictions returns only status and total; buckets under 10 are suppressed after the window minimum is checked. | Investigate sustained distribution changes with the drift report; do not infer individual values from counts. |
| Live MAE (hours) and within ±0.5h (fraction) | `python -m monitoring.live_accuracy --model-version "$MODEL_VERSION"`. This is **self-reported suggestion shown vs hours saved**, not offline holdout accuracy. The read pools tenants and excludes null suggestions. | At ≥ 1.25× the promoted offline holdout MAE and ≥ 30 pairs, compare drift and feedback coverage before deciding whether to roll back. |
| Hours PSI (unitless) and vocabulary OOV delta (fraction) | `python -m monitoring.drift`. Compare to the pinned bundle's training distribution and validation OOV rate, after tenant scrubbing. `baseline_unverified` includes legacy bundles without authenticated hashes; `baseline_mismatch` means rebuilt input does not match the authenticated metadata. | Any drift alert (PSI ≥ 0.2 or OOV delta ≥ 0.10): verify the exact window, loaded pin and synthetic source, then run the gate with an independent holdout. Do not promote just because of drift. |
| Gate failures or no record for 8 × 24 hours | Read `gates.jsonl`; rollback records do not count as gate runs. | For failure, use the recovery checks above; for staleness, check the schedule/supervisor and run the manual gate if necessary. |

Dashboard and alert definitions are in `observability.py`. Run
`python -m monitoring.observability --serving serving-15m.json --accuracy feedback.json --drift drift.json --records "$ML_OPERATOR_STORE/gates.jsonl" --offline-mae 0.6424 --initialized-at 2026-05-04T02:00:00Z`
with the current promoted holdout MAE and actual initialized time. The example MAE
is the shipped starter's holdout value rounded to four places, not a fixed threshold
for subsequent releases.

Metrics and sanitized service events go to local JSONL sinks when the operator store
is configured. The supervisor purges entries older than 30 days automatically;
metric publication also performs the purge. Do not retain exported proxy events
beyond the same 30 days. Gate and rollback JSONL records contain release lineage
only and are retained as long as their bundle. Never put raw or scrubbed text,
payloads, individual prediction/actual values, identities or secrets in sinks,
records, or workflow evidence.
