"""Focused tests for the isolated Question-Aware Model 2 pipeline."""

from __future__ import annotations

import math
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import joblib
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ai.app.question_aware_features import (  # noqa: E402
    INPUT_COLUMNS,
    format_model_input,
)
from ai.app.question_aware_predictor import (  # noqa: E402
    MODEL_PATH,
    TARGET_COLUMNS,
    predict_question_aware_answer,
)
from ai.training.train_question_aware_v2 import (  # noqa: E402
    DATASET_PATH,
    fit_final_model,
    load_training_data,
    make_model_inputs,
    select_alpha,
    validate_dataset_frame,
)


class QuestionAwareV2Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = load_training_data()

    def test_dataset_loads_with_expected_question_splits(self):
        self.assertEqual(len(self.data), 19_500)
        self.assertEqual(self.data["question_id"].nunique(), 390)
        self.assertEqual(
            self.data.groupby("split")["question_id"].nunique().to_dict(),
            {"test": 59, "train": 273, "validation": 58},
        )
        self.assertTrue(DATASET_PATH.is_file())

    def test_required_columns_are_checked(self):
        incomplete = self.data.drop(columns=["reference_answer"])
        with self.assertRaisesRegex(ValueError, "reference_answer"):
            validate_dataset_frame(incomplete)

    def test_question_level_split_leakage_is_rejected(self):
        leaked = self.data.copy()
        train_question = leaked.loc[leaked["split"] == "train", "question_id"].iloc[0]
        validation_index = leaked.index[leaked["split"] == "validation"][0]
        leaked.loc[validation_index, "question_id"] = train_question
        with self.assertRaisesRegex(ValueError, "split leakage"):
            validate_dataset_frame(leaked)

    def test_frozen_manifest_rejects_question_reassignment(self):
        reassigned = self.data.copy()
        train_question = reassigned.loc[
            reassigned["split"] == "train", "question_id"
        ].iloc[0]
        validation_question = reassigned.loc[
            reassigned["split"] == "validation", "question_id"
        ].iloc[0]
        train_rows = reassigned["question_id"] == train_question
        validation_rows = reassigned["question_id"] == validation_question
        reassigned.loc[train_rows, "split"] = "validation"
        reassigned.loc[validation_rows, "split"] = "train"

        with self.assertRaisesRegex(ValueError, "frozen split manifest"):
            validate_dataset_frame(reassigned)

    def test_formatter_includes_fields_and_shared_order(self):
        payload = {
            column: f"value for {column}"
            for column in INPUT_COLUMNS
        }
        expected_lines = [
            f"{column.replace('_', ' ').title()}: {payload[column]}"
            for column in INPUT_COLUMNS
        ]
        formatted = format_model_input(payload)

        self.assertEqual(formatted.splitlines(), expected_lines)
        self.assertIn(f"Reference Answer: {payload['reference_answer']}", formatted)
        self.assertIn(f"Expected Concepts: {payload['expected_concepts']}", formatted)
        self.assertIn(f"Question: {payload['question']}", formatted)
        self.assertIn(f"Candidate Answer: {payload['candidate_answer']}", formatted)
        self.assertEqual(
            make_model_inputs(pd.DataFrame([payload])),
            [formatted],
        )

        class CapturingVectorizer:
            def transform(self, values):
                self.values = list(values)
                return None

        class FixedModel:
            def predict(self, features):
                return [[50.0] * len(TARGET_COLUMNS)]

        vectorizer = CapturingVectorizer()
        artifact = {"vectorizer": vectorizer, "model": FixedModel()}
        with patch(
            "ai.app.question_aware_predictor._load_artifact",
            return_value=artifact,
        ):
            predict_question_aware_answer(payload)
        self.assertEqual(vectorizer.values, [formatted])

    def test_validation_selection_and_final_fit_work(self):
        train = self.data[self.data["split"] == "train"].head(120).copy()
        validation = self.data[self.data["split"] == "validation"].head(40).copy()
        selected_alpha, scores = select_alpha(train, validation, alphas=(0.1, 1.0))
        self.assertIn(str(selected_alpha), scores)
        self.assertEqual(set(scores), {"0.1", "1.0"})

        vectorizer, model = fit_final_model(train, validation, selected_alpha)
        prediction = model.predict(
            vectorizer.transform(make_model_inputs(validation.head(1)))
        )
        self.assertEqual(prediction.shape, (1, len(TARGET_COLUMNS)))

    def test_production_artifact_loads_and_predicts_all_outputs(self):
        self.assertTrue(
            MODEL_PATH.is_file(),
            f"Required trained Model 2 artifact is missing: {MODEL_PATH}",
        )
        artifact = joblib.load(MODEL_PATH)
        self.assertIsNotNone(artifact.get("vectorizer"))
        self.assertIsNotNone(artifact.get("model"))
        self.assertTrue(hasattr(artifact["vectorizer"], "vocabulary_"))
        self.assertTrue(hasattr(artifact["vectorizer"], "idf_"))
        self.assertTrue(hasattr(artifact["model"], "coef_"))
        self.assertEqual(artifact["target_columns"], list(TARGET_COLUMNS))
        self.assertEqual(artifact["input_columns"], list(INPUT_COLUMNS))
        self.assertEqual(artifact["model"].coef_.shape[0], len(TARGET_COLUMNS))
        self.assertEqual(
            artifact["model"].n_features_in_,
            len(artifact["vectorizer"].vocabulary_),
        )

        payload = self.data.loc[
            self.data["split"] == "test", list(INPUT_COLUMNS)
        ].iloc[0].to_dict()
        scores = predict_question_aware_answer(payload)
        self.assertEqual(set(scores), set(TARGET_COLUMNS))
        self.assertTrue(all(math.isfinite(score) for score in scores.values()))
        self.assertTrue(all(0 <= score <= 100 for score in scores.values()))

    def test_saved_artifact_inference_returns_bounded_scores(self):
        train = self.data[self.data["split"] == "train"].head(120).copy()
        validation = self.data[self.data["split"] == "validation"].head(40).copy()
        alpha, _ = select_alpha(train, validation, alphas=(1.0,))
        vectorizer, model = fit_final_model(train, validation, alpha)
        artifact = {
            "model": model,
            "vectorizer": vectorizer,
            "target_columns": list(TARGET_COLUMNS),
        }
        payload = self.data.loc[self.data["split"] == "test", list(INPUT_COLUMNS)].iloc[0].to_dict()

        with tempfile.TemporaryDirectory() as temp_dir:
            artifact_path = Path(temp_dir) / "model.joblib"
            joblib.dump(artifact, artifact_path)
            scores = predict_question_aware_answer(payload, artifact_path)

        self.assertEqual(set(scores), set(TARGET_COLUMNS))
        self.assertTrue(all(0 <= score <= 100 for score in scores.values()))

    def test_non_string_and_empty_values_are_rejected(self):
        valid_payload = {column: "sample text" for column in INPUT_COLUMNS}
        invalid_values = (
            None,
            float("nan"),
            float("inf"),
            float("-inf"),
            42,
            [],
            {},
            True,
        )
        for value in invalid_values:
            with self.subTest(value=value):
                payload = valid_payload.copy()
                payload["topic"] = value
                with self.assertRaisesRegex(ValueError, "must be strings"):
                    format_model_input(payload)

        for value in ("", "  ", "\t\n"):
            with self.subTest(value=repr(value)):
                payload = valid_payload.copy()
                payload["topic"] = value
                with self.assertRaisesRegex(ValueError, "must not be empty"):
                    format_model_input(payload)

    def test_missing_input_and_missing_artifact_are_explicit(self):
        with self.assertRaisesRegex(ValueError, "Missing required"):
            predict_question_aware_answer({"question": "Explain indexing"})
        with self.assertRaises(FileNotFoundError):
            predict_question_aware_answer(
                {column: "sample" for column in INPUT_COLUMNS},
                MODEL_PATH.parent / "missing-model.joblib",
            )


if __name__ == "__main__":
    unittest.main()
