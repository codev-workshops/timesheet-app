"""Run COD-10 training and evaluation on synthetic data."""

import argparse
import json
from pathlib import Path

from timesheet_ml.training import run

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent / "models")
    parser.add_argument("--report", type=Path, default=Path(__file__).resolve().parent / "REPORT.md")
    args = parser.parse_args()
    output = run(args.seed, args.output_dir, args.report)
    metadata = json.loads((output / "metadata.json").read_text())
    print(f"Wrote {output} and {args.report}")
    print(f"Test MAE improvement vs per-user mean: {metadata['test_mae_improvement']:.2%}")
