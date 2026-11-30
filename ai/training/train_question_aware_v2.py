"""Train and evaluate the independent, synthetic-data Model 2 baseline."""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path
from typing import Iterable

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score


ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ai.app.question_aware_features import INPUT_COLUMNS, format_model_input  # noqa: E402


DATASET_PATH = (
    ROOT
    / "datasets"
    / "nexora"
    / "question_aware_v2"
    / "data"
    / "synthetic_answer_evaluations.csv"
)
SPLIT_MANIFEST_PATH = (
    ROOT
    / "datasets"
    / "nexora"
    / "question_aware_v2"
    / "docs"
    / "question_split_manifest.json"
)
ARTIFACT_DIR = ROOT / "ai" / "models" / "question_aware_v2"
TARGET_COLUMNS = (
    "technical_correctness",
    "concept_coverage",
    "completeness",
    "question_relevance",
    "answer_structure",
    "clarity",
    "overall_score",
)
REQUIRED_COLUMNS = {
    "response_id",
    "question_id",
    *INPUT_COLUMNS,
    *TARGET_COLUMNS,
    "split",
    "label_origin",
    "evaluator_type",
    "is_synthetic",
}
EXPECTED_SPLIT_COUNTS = {
    "train": {"records": 13_650, "questions": 273},
    "validation": {"records": 2_900, "questions": 58},
    "test": {"records": 2_950, "questions": 59},
}
RIDGE_ALPHAS = (0.1, 1.0, 10.0, 100.0)
MODEL_NAME = "nexora_question_aware_answer_evaluation"
MODEL_VERSION = "2.0"
SYNTHETIC_LIMITATION = (
    "All dataset labels are synthetic and rule-assigned. Test metrics measure "
    "fit to synthetic generated labels, not verified real-world interview "
    "evaluation quality or human judgment."
)
VECTORIZER_CONFIG = {
    "analyzer": "word",
    "ngram_range": [1, 2],
    "max_features": 30_000,
    "sublinear_tf": True,
    "strip_accents": "unicode",
    "lowercase": True,
}


def load_question_split_manifest(
    manifest_path: str | Path = SPLIT_MANIFEST_PATH,
) -> dict[str, set[str]]:
    """Load and validate the frozen question-to-split membership manifest."""
    path = Path(manifest_path)
    if not path.is_file():
        raise FileNotFoundError(f"Question split manifest not found: {path}")

    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("Question split manifest must be a JSON object")
    question_ids = manifest.get("question_ids")
    if not isinstance(question_ids, dict):
        raise ValueError("Question split manifest is missing question_ids")
    if set(question_ids) != set(EXPECTED_SPLIT_COUNTS):
        raise ValueError(
            "Question split manifest must contain exactly "
            f"{sorted(EXPECTED_SPLIT_COUNTS)}"
        )

    result: dict[str, set[str]] = {}
    seen_question_ids: set[str] = set()
    for split, expected in EXPECTED_SPLIT_COUNTS.items():
        split_ids = question_ids[split]
        if not isinstance(split_ids, list) or not all(
            isinstance(question_id, str) and question_id.strip()
            for question_id in split_ids
        ):
            raise ValueError(
                f"Manifest question IDs for {split!r} must be non-empty strings"
            )
        if len(split_ids) != len(set(split_ids)):
            raise ValueError(f"Duplicate question IDs in manifest split {split!r}")
        if len(split_ids) != expected["questions"]:
            raise ValueError(
                f"Manifest split {split!r} has {len(split_ids)} question IDs; "
                f"expected {expected['questions']}"
            )

        split_id_set = set(split_ids)
        overlap = seen_question_ids.intersection(split_id_set)
        if overlap:
            raise ValueError(
                "Question IDs occur in multiple manifest splits: "
                f"{sorted(overlap)[:10]}"
            )
        seen_question_ids.update(split_id_set)
        result[split] = split_id_set
    return result


def validate_dataset_frame(
    data: pd.DataFrame,
    *,
    enforce_expected_counts: bool = True,
) -> pd.DataFrame:
    """Validate schema, relevant values, provenance and question-level splits."""
    missing_columns = REQUIRED_COLUMNS - set(data.columns)
    if missing_columns:
        raise ValueError(f"Dataset is missing required columns: {sorted(missing_columns)}")
    if data.empty:
        raise ValueError("The evaluation dataset contains no records")

    validated = data.copy()
    checked_columns = [
        "response_id",
        "question_id",
        *INPUT_COLUMNS,
        *TARGET_COLUMNS,
        "split",
        "label_origin",
        "evaluator_type",
        "is_synthetic",
    ]
    missing_values = validated[checked_columns].isna().sum()
    columns_with_missing_values = missing_values[missing_values > 0]
    if not columns_with_missing_values.empty:
        raise ValueError(
            "Missing values in required training/evaluation columns: "
            f"{columns_with_missing_values.to_dict()}"
        )

    for column in ("response_id", "question_id", *INPUT_COLUMNS, "split"):
        blank = validated[column].astype(str).str.strip().eq("")
        if blank.any():
            raise ValueError(
                f"Blank values in required column {column!r}: {int(blank.sum())} rows"
            )

    if validated["response_id"].duplicated().any():
        raise ValueError("Duplicate response_id values found")

    for target in TARGET_COLUMNS:
        validated[target] = pd.to_numeric(validated[target], errors="coerce")
        values = validated[target].to_numpy(dtype=float)
        if not np.isfinite(values).all():
            raise ValueError(f"Target {target!r} contains non-numeric or non-finite values")
        if ((values < 0) | (values > 100)).any():
            raise ValueError(f"Target {target!r} contains values outside the 0–100 range")

    allowed_splits = set(EXPECTED_SPLIT_COUNTS)
    observed_splits = set(validated["split"].astype(str))
    if observed_splits != allowed_splits:
        raise ValueError(
            f"Expected splits {sorted(allowed_splits)}, "
            f"found {sorted(observed_splits)}"
        )

    question_split_counts = validated.groupby("question_id")["split"].nunique()
    leaked_questions = question_split_counts[question_split_counts > 1]
    if not leaked_questions.empty:
        raise ValueError(
            "Question-level split leakage detected for question IDs: "
            f"{leaked_questions.index.astype(str).tolist()[:10]}"
        )

    frozen_question_ids = load_question_split_manifest()
    for split, expected_ids in frozen_question_ids.items():
        actual_ids = set(
            validated.loc[validated["split"] == split, "question_id"]
            .astype(str)
            .unique()
        )
        if actual_ids != expected_ids:
            missing_ids = sorted(expected_ids - actual_ids)
            unexpected_ids = sorted(actual_ids - expected_ids)
            raise ValueError(
                f"{split} question IDs do not match the frozen split manifest "
                f"(missing: {missing_ids[:10]}, unexpected: {unexpected_ids[:10]})"
            )

    is_synthetic = (
        validated["is_synthetic"].astype(str).str.strip().str.lower()
        .isin({"true", "1", "yes"})
    )
    if not is_synthetic.all():
        raise ValueError("Model 2 requires every record to be marked synthetic")
    if not validated["label_origin"].astype(str).eq("synthetic_rule_assigned").all():
        raise ValueError("Unexpected label_origin; expected synthetic_rule_assigned")

    if enforce_expected_counts:
        for split, expected in EXPECTED_SPLIT_COUNTS.items():
            split_data = validated[validated["split"] == split]
            actual_records = len(split_data)
            actual_questions = split_data["question_id"].nunique()
            if (
                actual_records != expected["records"]
                or actual_questions != expected["questions"]
            ):
                raise ValueError(
                    f"Unexpected {split} split size: "
                    f"{actual_records} records/{actual_questions} questions; "
                    f"expected {expected['records']}/{expected['questions']}"
                )

    return validated.reset_index(drop=True)


def load_training_data(
    dataset_path: str | Path = DATASET_PATH,
) -> pd.DataFrame:
    """Load and validate the predefined question-aware evaluation dataset."""
    path = Path(dataset_path)
    if not path.is_file():
        raise FileNotFoundError(f"Required Model 2 dataset not found: {path}")
    return validate_dataset_frame(pd.read_csv(path, low_memory=False))


def make_model_inputs(data: pd.DataFrame) -> list[str]:
    """Format the seven allowed text columns without using IDs or labels."""
    return [
        format_model_input(row)
        for row in data.loc[:, INPUT_COLUMNS].to_dict(orient="records")
    ]


def make_vectorizer() -> TfidfVectorizer:
    return TfidfVectorizer(
        ngram_range=tuple(VECTORIZER_CONFIG["ngram_range"]),
        max_features=VECTORIZER_CONFIG["max_features"],
        sublinear_tf=VECTORIZER_CONFIG["sublinear_tf"],
        strip_accents=VECTORIZER_CONFIG["strip_accents"],
        lowercase=VECTORIZER_CONFIG["lowercase"],
    )


def select_alpha(
    train: pd.DataFrame,
    validation: pd.DataFrame,
    alphas: Iterable[float] = RIDGE_ALPHAS,
) -> tuple[float, dict[str, float]]:
    """Select Ridge alpha by validation MAE using train-fitted text features."""
    alpha_values = tuple(alphas)
    if not alpha_values:
        raise ValueError("At least one Ridge alpha is required")

    vectorizer = make_vectorizer()
    train_features = vectorizer.fit_transform(make_model_inputs(train))
    validation_features = vectorizer.transform(make_model_inputs(validation))
    y_train = train.loc[:, TARGET_COLUMNS].to_numpy(dtype=float)
    y_validation = validation.loc[:, TARGET_COLUMNS].to_numpy(dtype=float)
    validation_scores: dict[str, float] = {}

    for alpha in alpha_values:
        candidate = Ridge(alpha=alpha)
        candidate.fit(train_features, y_train)
        predictions = np.clip(candidate.predict(validation_features), 0.0, 100.0)
        validation_scores[str(alpha)] = float(
            mean_absolute_error(y_validation, predictions)
        )

    best_alpha_key = min(validation_scores, key=validation_scores.get)
    return float(best_alpha_key), validation_scores


def fit_final_model(
    train: pd.DataFrame,
    validation: pd.DataFrame,
    alpha: float,
) -> tuple[TfidfVectorizer, Ridge]:
    """Fit the final vectorizer and multi-output Ridge on train plus validation."""
    development = pd.concat([train, validation], ignore_index=True)
    vectorizer = make_vectorizer()
    features = vectorizer.fit_transform(make_model_inputs(development))
    model = Ridge(alpha=alpha)
    model.fit(features, development.loc[:, TARGET_COLUMNS].to_numpy(dtype=float))
    return vectorizer, model


def calculate_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, object]:
    per_target: dict[str, dict[str, float | None]] = {}
    for index, target in enumerate(TARGET_COLUMNS):
        actual = y_true[:, index]
        predicted = y_pred[:, index]
        r2 = (
            float(r2_score(actual, predicted))
            if len(actual) >= 2 and np.var(actual) > 0
            else None
        )
        per_target[target] = {
            "mae": float(mean_absolute_error(actual, predicted)),
            "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
            "r2": r2,
        }

    macro: dict[str, float | None] = {}
    for metric in ("mae", "rmse", "r2"):
        values = [
            scores[metric]
            for scores in per_target.values()
            if scores[metric] is not None
        ]
        macro[metric] = float(np.mean(values)) if values else None
    return {"per_target": per_target, "macro_average": macro}


def _prediction_report(
    test: pd.DataFrame,
    actual: np.ndarray,
    predicted: np.ndarray,
) -> pd.DataFrame:
    report_columns = ["response_id", "question_id", *INPUT_COLUMNS]
    report = test.loc[:, report_columns].reset_index(drop=True).copy()
    for index, target in enumerate(TARGET_COLUMNS):
        report[f"actual_{target}"] = actual[:, index]
        report[f"predicted_{target}"] = predicted[:, index]
        report[f"absolute_error_{target}"] = np.abs(
            actual[:, index] - predicted[:, index]
        )
    return report


def train_and_evaluate(
    data: pd.DataFrame,
    artifact_dir: str | Path = ARTIFACT_DIR,
) -> dict[str, object]:
    """Train with predefined splits, evaluate the test set once, and save artifacts."""
    validated = validate_dataset_frame(data)
    train = validated[validated["split"] == "train"].copy()
    validation = validated[validated["split"] == "validation"].copy()
    test = validated[validated["split"] == "test"].copy()

    selected_alpha, validation_scores = select_alpha(train, validation)
    vectorizer, model = fit_final_model(train, validation, selected_alpha)

    test_features = vectorizer.transform(make_model_inputs(test))
    y_test = test.loc[:, TARGET_COLUMNS].to_numpy(dtype=float)
    test_predictions = np.clip(model.predict(test_features), 0.0, 100.0)

    training_means = train.loc[:, TARGET_COLUMNS].mean().to_numpy(dtype=float)
    baseline_predictions = np.tile(training_means, (len(test), 1))
    evaluation_date = date.today().isoformat()
    metrics: dict[str, object] = {
        "model_name": MODEL_NAME,
        "model_version": MODEL_VERSION,
        "evaluation_date": evaluation_date,
        "dataset_path": str(DATASET_PATH.relative_to(ROOT)),
        "dataset_is_synthetic": True,
        "synthetic_data_limitation": SYNTHETIC_LIMITATION,
        "score_range": [0, 100],
        "split_unit": "question_id",
        "counts": {
            "records": int(len(validated)),
            "questions": int(validated["question_id"].nunique()),
            "train_records": int(len(train)),
            "train_questions": int(train["question_id"].nunique()),
            "validation_records": int(len(validation)),
            "validation_questions": int(validation["question_id"].nunique()),
            "test_records": int(len(test)),
            "test_questions": int(test["question_id"].nunique()),
        },
        "validation_selection": {
            "metric": "macro_mean_absolute_error",
            "selected_alpha": selected_alpha,
            "scores_by_alpha": validation_scores,
        },
        "test": {
            "model": calculate_metrics(y_test, test_predictions),
            "training_mean_baseline": calculate_metrics(
                y_test, baseline_predictions
            ),
        },
    }

    output_dir = Path(artifact_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = output_dir / "question_aware_v2.joblib"
    metrics_path = output_dir / "metrics.json"
    metadata_path = output_dir / "metadata.json"
    predictions_path = output_dir / "test_predictions.csv"

    artifact = {
        "model_name": MODEL_NAME,
        "model_version": MODEL_VERSION,
        "model": model,
        "vectorizer": vectorizer,
        "input_columns": list(INPUT_COLUMNS),
        "target_columns": list(TARGET_COLUMNS),
        "feature_config": VECTORIZER_CONFIG,
        "score_min": 0.0,
        "score_max": 100.0,
    }
    joblib.dump(artifact, artifact_path)

    metadata = {
        "model_name": MODEL_NAME,
        "model_version": MODEL_VERSION,
        "dataset_path": str(DATASET_PATH.relative_to(ROOT)),
        "dataset_record_count": int(len(validated)),
        "input_columns": list(INPUT_COLUMNS),
        "output_columns": list(TARGET_COLUMNS),
        "split_counts": metrics["counts"],
        "selected_hyperparameters": {"ridge_alpha": selected_alpha},
        "validation_scores_by_alpha": validation_scores,
        "evaluation_date": evaluation_date,
        "dataset_is_synthetic": True,
        "synthetic_data_limitation": SYNTHETIC_LIMITATION,
        "feature_extraction": {
            **VECTORIZER_CONFIG,
            "input_format": "One labeled line per input field, in INPUT_COLUMNS order",
        },
        "python_version": sys.version,
        "scikit_learn_version": sklearn.__version__,
        "pandas_version": pd.__version__,
    }
    (output_dir / "metrics.json").write_text(
        json.dumps(metrics, indent=2, allow_nan=False), encoding="utf-8"
    )
    (output_dir / "metadata.json").write_text(
        json.dumps(metadata, indent=2, allow_nan=False), encoding="utf-8"
    )
    _prediction_report(test, y_test, test_predictions).to_csv(
        predictions_path, index=False
    )

    print(f"Selected Ridge alpha: {selected_alpha}")
    print("Validation MAE by alpha:")
    print(json.dumps(validation_scores, indent=2))
    print("Held-out test metrics:")
    print(json.dumps(metrics["test"], indent=2))
    print(f"Model:       {artifact_path.relative_to(ROOT)}")
    print(f"Metrics:     {metrics_path.relative_to(ROOT)}")
    print(f"Metadata:    {metadata_path.relative_to(ROOT)}")
    print(f"Predictions: {predictions_path.relative_to(ROOT)}")
    print(f"Limitation: {SYNTHETIC_LIMITATION}")
    return metrics


def main() -> None:
    print(f"Loading {DATASET_PATH.relative_to(ROOT)}")
    data = load_training_data()
    print(
        "Validated dataset: "
        f"{len(data)} records, {data['question_id'].nunique()} questions"
    )
    train_and_evaluate(data)


if __name__ == "__main__":
    main()
