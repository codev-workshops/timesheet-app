#!/usr/bin/env python3
"""CI gate: fail unless the trained model's MAE beats the global-mean baseline."""

import json
import sys
from pathlib import Path

path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "artifacts" / "metrics.json"
metrics = json.loads(path.read_text())
model_mae, baseline_mae = metrics["model"]["mae"], metrics["baseline"]["mae"]
print(f"model MAE={model_mae} baseline MAE={baseline_mae}")
if model_mae >= baseline_mae:
    sys.exit("Model MAE does not beat the global-mean baseline")
