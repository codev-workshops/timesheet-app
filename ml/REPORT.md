# COD-10 duration-model experiment

- Dataset: `v3-438302441ef7`, synthetic (seed=42, users=8, days=365).
- Selected model: `gbm_tfidf` (`cod10-5947a390e820`).
- Holdouts: validation from 2025-09-17; test from 2025-11-11.
- Reproduce: `python ml/generate_data.py && python ml/train.py` with the locked ML environment.

## Expanding-window cross-validation (3 folds, training dates only)

| Candidate | CV MAE (h) | Best parameters |
|---|---:|---|
| `ridge_tfidf` | 0.5918 | `{"alpha": 1.0}` |
| `gbm_tfidf` | 0.5918 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |
| `gbm_svd_embeddings` | 0.6274 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |

## Held-out test (COD-8 capped `hours`)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `global_mean` | 734 | 0.9240 | 1.2364 | 63.42% | 40.87% |
| `per_user_mean` | 734 | 0.9383 | 1.2408 | 65.91% | 40.74% |
| `per_client_mean` | 734 | 0.8586 | 1.1576 | 59.00% | 47.55% |
| `gbm_tfidf` | 734 | 0.6039 | 0.8960 | 31.91% | 65.53% |

MAE improvement vs per-user mean: **35.64%** (≥20% goal met).

The 90% residual interval was calibrated on validation (radius 1.25h before outward rounding and clipping). Observed test coverage: 91.14%; mean width 2.38h.

## Held-out test by client (selected model)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `client_104d64204500` | 16 | 0.6094 | 0.7421 | 41.13% | 62.50% |
| `client_153771e55331` | 18 | 0.2639 | 0.3486 | 37.24% | 88.89% |
| `client_15b694e74147` | 20 | 0.4750 | 0.7665 | 31.74% | 75.00% |
| `client_1c0b00ca246a` | 34 | 0.6324 | 1.0254 | 40.18% | 73.53% |
| `client_2b1e04977a0f` | 42 | 0.5617 | 0.8442 | 28.67% | 69.05% |
| `client_3995ff94ecab` | 18 | 0.7550 | 0.9966 | 39.78% | 50.00% |
| `client_426f4e404e2f` | 26 | 0.3365 | 0.5212 | 20.52% | 73.08% |
| `client_46b6341bedd5` | 25 | 0.7800 | 1.0271 | 30.39% | 48.00% |
| `client_4ecd550ff74e` | 32 | 0.6641 | 0.8535 | 33.15% | 59.38% |
| `client_51a80aa75a04` | 16 | 0.5000 | 0.6495 | 31.34% | 75.00% |
| `client_539d67f2c541` | 34 | 0.5956 | 0.7161 | 21.88% | 58.82% |
| `client_56f3f92acbdb` | 19 | 0.2237 | 0.3582 | 27.77% | 84.21% |
| `client_5709bd871a95` | 20 | 0.8465 | 1.6659 | 37.09% | 70.00% |
| `client_6527e309d068` | 30 | 0.3833 | 0.5204 | 29.44% | 76.67% |
| `client_687b25cee343` | 20 | 0.7045 | 0.9969 | 34.31% | 60.00% |
| `client_772bd31b880d` | 22 | 0.9018 | 1.2253 | 31.90% | 40.91% |
| `client_790a29bcf726` | 16 | 0.4219 | 0.5555 | 27.72% | 75.00% |
| `client_7e990de83cdb` | 17 | 0.7794 | 1.0727 | 41.57% | 64.71% |
| `client_82b65f08b45f` | 14 | 0.3929 | 0.4725 | 28.14% | 85.71% |
| `client_865a4ba22c81` | 14 | 0.5179 | 0.7039 | 20.57% | 64.29% |
| `client_9a5388758351` | 22 | 0.5909 | 0.7650 | 27.02% | 72.73% |
| `client_9ae7c17d72e0` | 18 | 0.5744 | 1.0340 | 27.31% | 66.67% |
| `client_9ea9e3ee1de9` | 25 | 0.5100 | 0.8261 | 30.60% | 72.00% |
| `client_a4d1b1dc54ab` | 32 | 0.6122 | 0.8883 | 28.54% | 62.50% |
| `client_a787f956833a` | 23 | 0.5909 | 0.9793 | 38.25% | 69.57% |
| `client_ba80871cad54` | 15 | 0.8500 | 1.0821 | 34.43% | 40.00% |
| `client_bacfb913d30a` | 20 | 0.9375 | 1.2311 | 39.30% | 45.00% |
| `client_bed7df23562d` | 17 | 0.4118 | 0.5423 | 31.63% | 82.35% |
| `client_bfef7d8caaf3` | 21 | 0.5357 | 0.7460 | 22.46% | 71.43% |
| `client_d01a315f3013` | 14 | 0.9171 | 1.3359 | 36.08% | 64.29% |
| `client_d71d84e4ef13` | 33 | 0.5985 | 0.7870 | 37.76% | 66.67% |
| `client_ec4022c77bf3` | 16 | 0.6719 | 0.7315 | 36.35% | 43.75% |
| `client_ecb19828bc56` | 25 | 0.8436 | 1.1555 | 36.60% | 52.00% |
