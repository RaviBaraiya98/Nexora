"""Tests for Model 1 and Model 2 behavior in the FastAPI analysis path."""

from __future__ import annotations

import math
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ai.app.analyzer import analyze_answer, deterministic_analysis
from ai.app.main import app
from ai.app.model_predictor import predict_answer_quality
from ai.app.question_context import lookup_exact_question_context
from ai.app.schemas import AnalyzeRequest
from ai.app.question_aware_predictor import TARGET_COLUMNS


QUESTION = "What is database normalization?"
ANSWER = "Normalization reduces repeated data and supports integrity."
QUESTION_CONTEXT = {
    "domain": "Software Engineering",
    "topic": "Databases",
    "question_intent": "Assess relational design knowledge",
    "reference_answer": "Normalization structures tables to reduce redundancy.",
    "expected_concepts": "redundancy, table structure, integrity",
}


def make_request(question_context=None, question_id="question-1") -> AnalyzeRequest:
    return AnalyzeRequest(
        company="Nexora",
        role="Software Engineer",
        question=QUESTION,
        answer=ANSWER,
        question_id=question_id,
        question_context=question_context,
    )


class AnalyzerIntegrationTests(unittest.IsolatedAsyncioTestCase):
    def test_rule_based_feedback_mentions_matched_and_missing_topic_concepts(self):
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question="What is the difference between stack and heap memory?",
            answer=(
                "Stack stores local variables, while heap stores dynamically "
                "allocated objects."
            ),
        )

        result = deterministic_analysis(request)

        self.assertTrue(any("stack memory" in item for item in result.strengths))
        self.assertTrue(any("access and performance" in item for item in result.weaknesses))
        self.assertTrue(any("access and performance" in item for item in result.recommendations))
        self.assertNotIn("Provides a developed response", result.strengths)
        self.assertNotIn(
            "Explain why the stated differences or properties matter",
            result.weaknesses,
        )

    def test_unknown_topic_does_not_return_repeated_generic_feedback(self):
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question="How does dependency injection help application design?",
            answer=(
                "It provides a way to organize dependencies and make the "
                "application easier to test and maintain."
            ),
        )

        result = deterministic_analysis(request)

        self.assertEqual(result.source, "deterministic-unknown-topic")
        self.assertEqual(result.detected, [])
        self.assertEqual(result.missing, [])
        self.assertEqual(result.strengths, [])
        self.assertEqual(result.weaknesses, [])
        self.assertEqual(result.recommendations, [])

    async def test_model2_receives_all_seven_inputs_and_keeps_model1_separate(self):
        scores = {target: 70.0 for target in TARGET_COLUMNS}
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=76.5),
            patch(
                "ai.app.analyzer.predict_question_aware_answer",
                return_value=scores,
            ) as model2_predictor,
        ):
            result = await analyze_answer(make_request(QUESTION_CONTEXT))

        model2_predictor.assert_called_once_with(
            {
                **QUESTION_CONTEXT,
                "question": QUESTION,
                "candidate_answer": ANSWER,
            }
        )
        self.assertEqual(result.predicted_answer_quality_score, 76.5)
        self.assertEqual(result.model1_status, "available")
        self.assertEqual(result.model2_evaluation.status, "available")
        self.assertEqual(result.model2_evaluation.scores, scores)
        self.assertEqual(result.question_id, "question-1")
        self.assertIsInstance(result.technical_relevance, int)
        self.assertIsInstance(result.strengths, list)
        self.assertIsInstance(result.recommendations, list)

    async def test_missing_reference_context_keeps_existing_analysis(self):
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=60.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch(
                "ai.app.analyzer.predict_question_aware_answer"
            ) as model2_predictor,
        ):
            result = await analyze_answer(make_request())

        model2_predictor.assert_not_called()
        self.assertEqual(result.model1_status, "available")
        self.assertEqual(result.model2_evaluation.status, "unavailable")
        self.assertEqual(
            result.model2_evaluation.reason,
            "reference_context_unavailable",
        )
        self.assertIsInstance(result.detected, list)
        self.assertIsInstance(result.missing, list)

    async def test_model2_artifact_failure_does_not_fail_analysis(self):
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=55.0),
            patch(
                "ai.app.analyzer.predict_question_aware_answer",
                side_effect=FileNotFoundError("local artifact path"),
            ),
        ):
            result = await analyze_answer(make_request(QUESTION_CONTEXT))

        self.assertEqual(result.model1_status, "available")
        self.assertEqual(result.predicted_answer_quality_score, 55.0)
        self.assertEqual(result.model2_evaluation.status, "unavailable")
        self.assertEqual(
            result.model2_evaluation.reason,
            "model_artifact_unavailable",
        )
        self.assertIsNotNone(result.source)

    async def test_invalid_partial_context_does_not_reach_model2(self):
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=None),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch(
                "ai.app.analyzer.predict_question_aware_answer"
            ) as model2_predictor,
        ):
            result = await analyze_answer(
                make_request({"reference_answer": "A partial reference"})
            )

        model2_predictor.assert_not_called()
        self.assertEqual(result.model1_status, "unavailable")
        self.assertEqual(result.model2_evaluation.status, "unavailable")
        self.assertIsNone(result.predicted_answer_quality_score)

    def test_exact_question_knowledge_lookup_does_not_use_loose_matching(self):
        question = "Define OOP. What are its key characteristics?"
        context = lookup_exact_question_context(question)
        self.assertIsNotNone(context)
        self.assertEqual(context["domain"], "Programming Fundamentals")
        self.assertTrue(context["reference_answer"])
        self.assertTrue(context["expected_concepts"])
        self.assertIsNone(lookup_exact_question_context(f"{question} Please compare."))

    def test_existing_endpoint_keeps_legacy_fields_and_adds_model_status(self):
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=75.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
        ):
            response = TestClient(app).post(
                "/v1/analyze",
                json={
                    "company": "Nexora",
                    "role": "Developer",
                    "question": QUESTION,
                    "answer": ANSWER,
                    "question_id": "question-api-1",
                },
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["predicted_answer_quality_score"], 75.0)
        self.assertEqual(body["model1_status"], "available")
        self.assertEqual(body["question_id"], "question-api-1")
        self.assertEqual(
            body["model2_evaluation"]["reason"],
            "reference_context_unavailable",
        )
        self.assertIn("technical_relevance", body)
        self.assertIn("recommendations", body)

    def test_invalid_optional_context_does_not_reject_analysis_request(self):
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=75.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
        ):
            response = TestClient(app).post(
                "/v1/analyze",
                json={
                    "company": "Nexora",
                    "role": "Developer",
                    "question": QUESTION,
                    "answer": ANSWER,
                    "question_context": ["not", "an", "object"],
                },
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["model1_status"], "available")
        self.assertEqual(
            body["model2_evaluation"]["reason"],
            "reference_context_invalid",
        )

    def test_existing_endpoint_runs_both_production_models_with_context(self):
        response = TestClient(app).post(
            "/v1/analyze",
            json={
                "company": "Nexora",
                "role": "Developer",
                "question": QUESTION,
                "answer": ANSWER,
                "question_context": QUESTION_CONTEXT,
            },
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["model1_status"], "available")
        self.assertIsNotNone(body["predicted_answer_quality_score"])
        self.assertEqual(body["model2_evaluation"]["status"], "available")
        self.assertEqual(
            set(body["model2_evaluation"]["scores"]),
            set(TARGET_COLUMNS),
        )
        self.assertTrue(
            all(
                0 <= score <= 100
                for score in body["model2_evaluation"]["scores"].values()
            )
        )

    def test_dataset_question_context_runs_production_model2_without_provider_context(self):
        question = "Define OOP. What are its key characteristics?"
        context = lookup_exact_question_context(question)
        question_id = "knowledge:NQ001_1"
        response = TestClient(app).post(
            "/v1/analyze",
            json={
                "company": "Nexora",
                "role": "Software Engineer",
                "question": question,
                "answer": (
                    "Object-oriented programming organizes code around objects "
                    "that combine state and behavior."
                ),
                "question_id": question_id,
                "question_context": context,
                "question_context_question_id": question_id,
                "question_context_source": "exact_question_knowledge",
                "question_context_status": "dataset_unreviewed",
            },
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        evaluation = body["model2_evaluation"]
        self.assertEqual(body["model1_status"], "available")
        self.assertEqual(evaluation["status"], "available")
        self.assertEqual(evaluation["context_source"], "exact_question_knowledge")
        self.assertEqual(evaluation["context_status"], "dataset_unreviewed")
        self.assertEqual(set(evaluation["scores"]), set(TARGET_COLUMNS))
        self.assertTrue(
            all(
                math.isfinite(score) and 0 <= score <= 100
                for score in evaluation["scores"].values()
            )
        )

    def test_existing_model1_artifact_prediction_still_works(self):
        score = predict_answer_quality(ANSWER)
        self.assertIsNotNone(score)
        self.assertTrue(math.isfinite(score))

    async def test_generated_context_is_marked_unreviewed(self):
        context = {
            "domain": "Database Systems",
            "topic": "Relational database normalization",
            "question_intent": "Assess how normalization organizes relational tables",
            "reference_answer": (
                "Database normalization organizes relational tables into normal "
                "forms to reduce repeated data and improve integrity."
            ),
            "expected_concepts": "relational tables | repeated data | integrity",
        }
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question=QUESTION,
            answer=ANSWER,
            question_id="question-42",
            question_context=context,
            question_context_question_id="question-42",
            question_context_source="configured_provider",
            question_context_status="generated_unreviewed",
        )
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=72.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch(
                "ai.app.analyzer.predict_question_aware_answer",
                return_value={target: 65.0 for target in TARGET_COLUMNS},
            ) as model2_predictor,
        ):
            result = await analyze_answer(request)

        model2_predictor.assert_called_once()
        self.assertEqual(result.question_id, "question-42")
        self.assertEqual(result.model2_evaluation.status, "available")
        self.assertEqual(
            result.model2_evaluation.context_source,
            "configured_provider",
        )
        self.assertEqual(
            result.model2_evaluation.context_status,
            "generated_unreviewed",
        )

    async def test_gemini_generated_context_reaches_model2_without_changing_model1(self):
        context = {
            "domain": "Database Systems",
            "topic": "Relational database normalization",
            "question_intent": "Assess how normalization organizes relational tables",
            "reference_answer": (
                "Database normalization organizes relational tables into normal "
                "forms to reduce repeated data and improve integrity."
            ),
            "expected_concepts": "relational tables | repeated data | integrity",
        }
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question=QUESTION,
            answer=ANSWER,
            question_id="question-gemini-1",
            question_context=context,
            question_context_question_id="question-gemini-1",
            question_context_source="gemini_generated",
            question_context_status="generated_unreviewed",
        )
        scores = {target: 68.0 for target in TARGET_COLUMNS}
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=76.5),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch(
                "ai.app.analyzer.predict_question_aware_answer",
                return_value=scores,
            ) as model2_predictor,
        ):
            result = await analyze_answer(request)

        model2_predictor.assert_called_once()
        self.assertEqual(result.model1_status, "available")
        self.assertEqual(result.predicted_answer_quality_score, 76.5)
        self.assertEqual(result.model2_evaluation.status, "available")
        self.assertEqual(result.model2_evaluation.context_source, "gemini_generated")
        self.assertEqual(result.model2_evaluation.context_status, "generated_unreviewed")

    async def test_irrelevant_generated_context_is_rejected(self):
        context = {
            "domain": "Web Development",
            "topic": "CSS selectors",
            "question_intent": "Explain how CSS selectors style web pages",
            "reference_answer": (
                "CSS selectors target HTML elements so style declarations can "
                "control the presentation of web pages."
            ),
            "expected_concepts": "selectors | style declarations",
        }
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question=QUESTION,
            answer=ANSWER,
            question_id="question-43",
            question_context=context,
            question_context_question_id="question-43",
            question_context_source="configured_provider",
            question_context_status="generated_unreviewed",
        )
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=72.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch("ai.app.analyzer.predict_question_aware_answer") as model2_predictor,
        ):
            result = await analyze_answer(request)

        model2_predictor.assert_not_called()
        self.assertEqual(
            result.model2_evaluation.reason,
            "reference_answer_not_relevant",
        )

    async def test_context_identity_mismatch_is_not_used(self):
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question=QUESTION,
            answer=ANSWER,
            question_id="question-44",
            question_context=QUESTION_CONTEXT,
            question_context_question_id="different-question",
            question_context_source="approved_question_context",
            question_context_status="approved",
        )
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=72.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch("ai.app.analyzer.predict_question_aware_answer") as model2_predictor,
        ):
            result = await analyze_answer(request)

        model2_predictor.assert_not_called()
        self.assertEqual(
            result.model2_evaluation.reason,
            "context_identity_mismatch",
        )

    async def test_provider_unavailable_reason_is_preserved(self):
        request = AnalyzeRequest(
            company="Nexora",
            role="Software Engineer",
            question="How does an unfamiliar protocol coordinate replica writes?",
            answer=ANSWER,
            question_id="question-45",
            question_context_reason="context_provider_not_configured",
        )
        with (
            patch("ai.app.analyzer.predict_answer_quality", return_value=72.0),
            patch(
                "ai.app.analyzer.lookup_exact_question_context",
                return_value=None,
            ),
            patch("ai.app.analyzer.predict_question_aware_answer") as model2_predictor,
        ):
            result = await analyze_answer(request)

        model2_predictor.assert_not_called()
        self.assertEqual(
            result.model2_evaluation.reason,
            "context_provider_not_configured",
        )
