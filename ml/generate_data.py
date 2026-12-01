"""Generate the COD-8 synthetic dataset used by the default COD-10 run."""

import sys

from timesheet_ml.data.build_dataset import main

if __name__ == "__main__":
    main(["--synthetic", *sys.argv[1:]])
