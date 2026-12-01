# COD-10 duration-model experiment

- Dataset: `v3-3e35ee7ce281`, synthetic (seed=42, users=8, days=365).
- Selected models: one per tenant (`cod10-01f21ac1f5b4`).
- Holdouts: validation from 2025-09-17; test from 2025-11-11.
- Reproduce: `python ml/generate_data.py && python ml/train.py` with the locked ML environment.

## Expanding-window cross-validation (3 folds, training dates only)

| Tenant | Candidate | CV MAE (h) | Best parameters | Selected |
|---|---|---:|---|---|
| `user_33281ff12d77` | `ridge_tfidf` | 0.6404 | `{"alpha": 1.0}` | yes |
| `user_33281ff12d77` | `gbm_tfidf` | 0.7177 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_33281ff12d77` | `gbm_svd_embeddings` | 0.7273 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_4c5eafabdc29` | `ridge_tfidf` | 0.7185 | `{"alpha": 1.0}` | yes |
| `user_4c5eafabdc29` | `gbm_tfidf` | 0.7281 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_4c5eafabdc29` | `gbm_svd_embeddings` | 0.7253 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_56b3b2d81ec8` | `ridge_tfidf` | 0.6398 | `{"alpha": 1.0}` | yes |
| `user_56b3b2d81ec8` | `gbm_tfidf` | 0.6590 | `{"histgradientboostingregressor__max_leaf_nodes": 15}` |  |
| `user_56b3b2d81ec8` | `gbm_svd_embeddings` | 0.6741 | `{"histgradientboostingregressor__max_leaf_nodes": 15}` |  |
| `user_8ed678776ea7` | `ridge_tfidf` | 0.5649 | `{"alpha": 1.0}` | yes |
| `user_8ed678776ea7` | `gbm_tfidf` | 0.6128 | `{"histgradientboostingregressor__max_leaf_nodes": 15}` |  |
| `user_8ed678776ea7` | `gbm_svd_embeddings` | 0.6190 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_934fbb19f571` | `ridge_tfidf` | 0.5867 | `{"alpha": 1.0}` | yes |
| `user_934fbb19f571` | `gbm_tfidf` | 0.5938 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_934fbb19f571` | `gbm_svd_embeddings` | 0.6008 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_a5f5250d5958` | `ridge_tfidf` | 0.6855 | `{"alpha": 1.0}` | yes |
| `user_a5f5250d5958` | `gbm_tfidf` | 0.7004 | `{"histgradientboostingregressor__max_leaf_nodes": 15}` |  |
| `user_a5f5250d5958` | `gbm_svd_embeddings` | 0.7262 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_cc3755eae236` | `ridge_tfidf` | 0.6709 | `{"alpha": 1.0}` | yes |
| `user_cc3755eae236` | `gbm_tfidf` | 0.7315 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_cc3755eae236` | `gbm_svd_embeddings` | 0.7433 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_e9c5a896045d` | `ridge_tfidf` | 0.7068 | `{"alpha": 1.0}` | yes |
| `user_e9c5a896045d` | `gbm_tfidf` | 0.7405 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |
| `user_e9c5a896045d` | `gbm_svd_embeddings` | 0.7847 | `{"histgradientboostingregressor__max_leaf_nodes": 7}` |  |

## Held-out test (COD-8 capped `hours`)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `global_mean` | 734 | 0.9356 | 1.3171 | 63.44% | 40.87% |
| `per_user_mean` | 734 | 0.9544 | 1.3171 | 67.54% | 40.19% |
| `per_client_mean` | 734 | 0.8716 | 1.2386 | 59.35% | 47.55% |
| `tenant_models` | 734 | 0.6424 | 0.9876 | 34.86% | 61.44% |

MAE improvement vs per-user mean: **32.69%** (≥20% goal met).

The 90% residual intervals were calibrated on each tenant's own validation rows before outward rounding and clipping. Observed test coverage: 94.41%; mean width 2.82h.

## Held-out test by client (selected model)

| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |
|---|---:|---:|---:|---:|---:|
| `client_104d64204500` | 16 | 0.6406 | 0.7731 | 47.90% | 56.25% |
| `client_153771e55331` | 18 | 0.3889 | 0.5590 | 50.99% | 77.78% |
| `client_15b694e74147` | 20 | 0.5750 | 0.8216 | 36.70% | 70.00% |
| `client_1c0b00ca246a` | 34 | 0.6765 | 1.0091 | 45.36% | 73.53% |
| `client_2b1e04977a0f` | 42 | 0.5543 | 0.7615 | 29.21% | 54.76% |
| `client_3995ff94ecab` | 18 | 1.2556 | 2.7357 | 55.06% | 50.00% |
| `client_426f4e404e2f` | 26 | 0.3365 | 0.4573 | 20.36% | 80.77% |
| `client_46b6341bedd5` | 25 | 0.7800 | 0.9772 | 32.28% | 48.00% |
| `client_4ecd550ff74e` | 32 | 0.7266 | 0.8626 | 40.17% | 43.75% |
| `client_51a80aa75a04` | 16 | 0.4375 | 0.6060 | 26.29% | 81.25% |
| `client_539d67f2c541` | 34 | 0.5662 | 0.7238 | 20.02% | 61.76% |
| `client_56f3f92acbdb` | 19 | 0.2500 | 0.3489 | 30.40% | 89.47% |
| `client_5709bd871a95` | 20 | 0.8375 | 1.5542 | 39.05% | 65.00% |
| `client_6527e309d068` | 30 | 0.4833 | 0.5951 | 37.79% | 63.33% |
| `client_687b25cee343` | 20 | 0.7595 | 1.0507 | 34.66% | 55.00% |
| `client_772bd31b880d` | 22 | 0.7841 | 1.1567 | 28.94% | 72.73% |
| `client_790a29bcf726` | 16 | 0.4688 | 0.5929 | 29.68% | 75.00% |
| `client_7e990de83cdb` | 17 | 0.7794 | 0.9452 | 42.67% | 47.06% |
| `client_82b65f08b45f` | 14 | 0.3929 | 0.5428 | 29.71% | 78.57% |
| `client_865a4ba22c81` | 14 | 0.4821 | 0.6648 | 20.57% | 64.29% |
| `client_9a5388758351` | 22 | 0.5909 | 0.8188 | 25.73% | 68.18% |
| `client_9ae7c17d72e0` | 18 | 0.6528 | 0.9878 | 33.20% | 55.56% |
| `client_9ea9e3ee1de9` | 25 | 0.5900 | 0.9341 | 34.07% | 68.00% |
| `client_a4d1b1dc54ab` | 32 | 0.7266 | 1.0317 | 34.88% | 56.25% |
| `client_a787f956833a` | 23 | 0.5326 | 0.7854 | 38.87% | 65.22% |
| `client_ba80871cad54` | 15 | 0.9333 | 1.1030 | 39.09% | 20.00% |
| `client_bacfb913d30a` | 20 | 0.9125 | 1.2132 | 37.38% | 45.00% |
| `client_bed7df23562d` | 17 | 0.4412 | 0.6002 | 37.46% | 70.59% |
| `client_bfef7d8caaf3` | 21 | 0.5476 | 0.6814 | 27.26% | 61.90% |
| `client_d01a315f3013` | 14 | 0.9421 | 1.4659 | 34.88% | 57.14% |
| `client_d71d84e4ef13` | 33 | 0.6364 | 0.8211 | 38.96% | 60.61% |
| `client_ec4022c77bf3` | 16 | 0.7188 | 0.7856 | 41.34% | 37.50% |
| `client_ecb19828bc56` | 25 | 0.9100 | 1.3370 | 38.06% | 56.00% |
