"""Independent inference interface for Nexora Question-Aware Model 2."""

from __future__ import annotations

import math
from functools import lru_cache
from pathlib import Path
from typing import Mapping

import joblib
import numpy as np

from .question_aware_features import format_model_input


TARGET_COLUMNS = (
    "technical_correctness",
    "concept_coverage",
    "completeness",
    "question_relevance",
    "answer_structure",
    "clarity",
    "overall_score",
)
MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "question_aware_v2"
    / "question_aware_v2.joblib"
)


@lru_cache(maxsize=4)
def _load_artifact(path: str) -> dict[str, object]:
    model_path = Path(path)
    if not model_path.is_file():
        raise FileNotFoundError(f"Question-aware Model 2 artifact not found: {model_path}")

    artifact = joblib.load(model_path)
    if not isinstance(artifact, dict):
        raise ValueError("Unsupported question-aware Model 2 artifact format")
    if artifact.get("model") is None or artifact.get("vectorizer") is None:
        raise ValueError("Model 2 artifact must include its fitted model and vectorizer")
    if tuple(artifact.get("target_columns", ())) != TARGET_COLUMNS:
        raise ValueError("Model 2 artifact has unexpected output columns")
    return artifact


def predict_question_aware_answer(
    payload: Mapping[str, object],
    model_path: str | Path = MODEL_PATH,
) -> dict[str, float]:
    """Predict all seven 0–100 scores from a complete structured input."""
    if not isinstance(payload, Mapping):
        raise TypeError("Model 2 input must be a mapping of named text fields")

    model_input = format_model_input(payload)
    artifact = _load_artifact(str(Path(model_path)))
    vectorizer = artifact["vectorizer"]
    model = artifact["model"]

    features = vectorizer.transform([model_input])
    predictions = np.asarray(model.predict(features), dtype=float).reshape(-1)
    if predictions.size != len(TARGET_COLUMNS):
        raise ValueError(
            f"Model 2 returned {predictions.size} outputs; "
            f"expected {len(TARGET_COLUMNS)}"
        )
    if not all(math.isfinite(float(value)) for value in predictions):
        raise ValueError("Model 2 returned a non-finite score")

    bounded = np.clip(predictions, 0.0, 100.0)
    return {
        target: round(float(score), 2)
        for target, score in zip(TARGET_COLUMNS, bounded)
    }
