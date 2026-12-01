"""FastAPI inference service for task-duration prediction."""

import datetime as dt
import os
from functools import lru_cache
from pathlib import Path

import joblib
import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from features import FEATURE_COLUMNS

MIN_HOURS = 0.25
MAX_HOURS = 24.0
MODEL_PATH = Path(os.environ.get("MODEL_PATH", Path(__file__).resolve().parent / "artifacts" / "model.joblib"))

app = FastAPI(title="Timesheet task-duration prediction")


class PredictRequest(BaseModel):
    clientId: int = Field(gt=0)
    description: str = Field(min_length=1, max_length=1000)
    date: dt.date


class PredictResponse(BaseModel):
    predictedHours: float


@lru_cache(maxsize=1)
def load_model():
    return joblib.load(MODEL_PATH)


@app.get("/health")
def health():
    return {"status": "OK", "modelLoaded": MODEL_PATH.exists()}


@app.post("/predict", response_model=PredictResponse)
def predict(request: PredictRequest) -> PredictResponse:
    row = pd.DataFrame(
        [{"client_id": request.clientId, "description": request.description, "date": request.date.isoformat()}],
        columns=FEATURE_COLUMNS,
    )
    hours = float(load_model().predict(row)[0])
    return PredictResponse(predictedHours=round(min(max(hours, MIN_HOURS), MAX_HOURS), 2))
