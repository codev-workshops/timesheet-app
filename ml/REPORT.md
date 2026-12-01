# COD-10 duration-model experiment

- Dataset: `v3-3e35ee7ce281`, synthetic (seed=42, users=8, days=365).
- Selected model: `ridge_tfidf` (`cod10-aa68df916b98`).
- Holdouts: validation from 2025-09-17; test from 2025-11-11.
- Reproduce: `python ml/generate_data.py && python ml/train.py` with the locked ML environment.

## Expanding-window cross-validation (3 folds, training dates only)

| Candidate | CV MAE (h) | Best parameters |
|---|---:|---|
| `ridge_tfidf` | 0.6091 | `{"alpha": 1.0}` |
| `gbm_tfidf` | 0.6098 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |
| `gbm_svd_embeddings` | 0.6429 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |

## Held-out test (COD-8 capped `hours`)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `global_mean` | 734 | 0.9356 | 1.3171 | 63.44% | 40.87% |
| `per_user_mean` | 734 | 0.9544 | 1.3171 | 67.54% | 40.19% |
| `per_client_mean` | 734 | 0.8716 | 1.2386 | 59.35% | 47.55% |
| `ridge_tfidf` | 734 | 0.6162 | 0.9773 | 32.01% | 64.85% |

MAE improvement vs per-user mean: **35.44%** (≥20% goal met).

The 90% residual interval was calibrated on validation (radius 1.25h before outward rounding and clipping). Observed test coverage: 91.28%; mean width 2.38h.

## Held-out test by client (selected model)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `client_104d64204500` | 16 | 0.6250 | 0.7500 | 42.97% | 56.25% |
| `client_153771e55331` | 18 | 0.2361 | 0.3385 | 31.81% | 88.89% |
| `client_15b694e74147` | 20 | 0.4875 | 0.7806 | 30.63% | 80.00% |
| `client_1c0b00ca246a` | 34 | 0.6324 | 1.0055 | 40.79% | 70.59% |
| `client_2b1e04977a0f` | 42 | 0.5186 | 0.7086 | 27.10% | 71.43% |
| `client_3995ff94ecab` | 18 | 1.2694 | 2.7350 | 53.69% | 44.44% |
| `client_426f4e404e2f` | 26 | 0.3365 | 0.5072 | 20.39% | 73.08% |
| `client_46b6341bedd5` | 25 | 0.7400 | 0.9695 | 29.57% | 48.00% |
| `client_4ecd550ff74e` | 32 | 0.6562 | 0.8339 | 34.04% | 59.38% |
| `client_51a80aa75a04` | 16 | 0.4844 | 0.6343 | 30.09% | 75.00% |
| `client_539d67f2c541` | 34 | 0.6103 | 0.7339 | 21.94% | 55.88% |
| `client_56f3f92acbdb` | 19 | 0.2237 | 0.3295 | 25.31% | 89.47% |
| `client_5709bd871a95` | 20 | 0.8125 | 1.5602 | 36.35% | 75.00% |
| `client_6527e309d068` | 30 | 0.3667 | 0.4958 | 26.63% | 83.33% |
| `client_687b25cee343` | 20 | 0.7220 | 1.1220 | 30.74% | 55.00% |
| `client_772bd31b880d` | 22 | 0.9432 | 1.3132 | 33.40% | 40.91% |
| `client_790a29bcf726` | 16 | 0.4219 | 0.5555 | 27.72% | 75.00% |
| `client_7e990de83cdb` | 17 | 0.7206 | 0.9758 | 39.06% | 64.71% |
| `client_82b65f08b45f` | 14 | 0.4286 | 0.5261 | 31.79% | 78.57% |
| `client_865a4ba22c81` | 14 | 0.5179 | 0.6976 | 19.20% | 57.14% |
| `client_9a5388758351` | 22 | 0.5909 | 0.7870 | 26.30% | 68.18% |
| `client_9ae7c17d72e0` | 18 | 0.5694 | 0.9807 | 25.61% | 66.67% |
| `client_9ea9e3ee1de9` | 25 | 0.4900 | 0.7890 | 30.36% | 72.00% |
| `client_a4d1b1dc54ab` | 32 | 0.6562 | 1.0232 | 30.04% | 62.50% |
| `client_a787f956833a` | 23 | 0.5543 | 0.8550 | 37.52% | 73.91% |
| `client_ba80871cad54` | 15 | 0.7500 | 0.9421 | 32.31% | 46.67% |
| `client_bacfb913d30a` | 20 | 0.9750 | 1.2400 | 41.09% | 45.00% |
| `client_bed7df23562d` | 17 | 0.4412 | 0.5941 | 36.76% | 82.35% |
| `client_bfef7d8caaf3` | 21 | 0.5357 | 0.6965 | 23.65% | 57.14% |
| `client_d01a315f3013` | 14 | 1.0671 | 1.5271 | 42.74% | 57.14% |
| `client_d71d84e4ef13` | 33 | 0.5833 | 0.7675 | 35.93% | 66.67% |
| `client_ec4022c77bf3` | 16 | 0.7031 | 0.7781 | 37.97% | 37.50% |
| `client_ecb19828bc56` | 25 | 0.8900 | 1.2440 | 37.08% | 52.00% |
