import unittest

from ai.app.question_context_validation import validate_generated_context


QUESTION = "How does database normalization reduce repeated data?"
VALID_CONTEXT = {
    "domain": "Database Systems",
    "topic": "Relational database normalization",
    "question_intent": "Assess relational table design and redundancy",
    "reference_answer": (
        "Database normalization organizes relational tables into normal forms "
        "to reduce repeated data and improve integrity."
    ),
    "expected_concepts": "relational tables | repeated data | integrity",
}


class QuestionContextValidationTests(unittest.TestCase):
    def test_relevant_generated_context_passes_conservative_checks(self):
        self.assertIsNone(validate_generated_context(QUESTION, VALID_CONTEXT))

    def test_missing_context_field_is_rejected(self):
        incomplete = dict(VALID_CONTEXT)
        incomplete["reference_answer"] = " "
        self.assertEqual(
            validate_generated_context(QUESTION, incomplete),
            "generated_context_incomplete",
        )

    def test_unrelated_reference_answer_is_rejected(self):
        unrelated = {
            **VALID_CONTEXT,
            "topic": "Web page styling",
            "reference_answer": (
                "CSS selectors target HTML elements so style declarations can "
                "control the presentation of web pages."
            ),
            "expected_concepts": "selectors | style declarations",
        }
        self.assertEqual(
            validate_generated_context(QUESTION, unrelated),
            "reference_answer_not_relevant",
        )

    def test_topic_overlap_does_not_replace_reference_relevance(self):
        unrelated = {
            **VALID_CONTEXT,
            "topic": "Database normalization",
            "reference_answer": (
                "CSS selectors target HTML elements so style declarations can "
                "control the presentation of web pages."
            ),
            "expected_concepts": "selectors | style declarations",
        }
        self.assertEqual(
            validate_generated_context(QUESTION, unrelated),
            "reference_answer_not_relevant",
        )

    def test_expected_concepts_must_appear_in_the_reference_evidence(self):
        unrelated_concepts = {
            **VALID_CONTEXT,
            "expected_concepts": "balanced tree rotations | graph traversal",
        }
        self.assertEqual(
            validate_generated_context(QUESTION, unrelated_concepts),
            "expected_concepts_not_relevant",
        )

    def test_generic_context_is_rejected(self):
        generic = {
            **VALID_CONTEXT,
            "domain": "General",
            "topic": "Unknown",
        }
        self.assertEqual(
            validate_generated_context(QUESTION, generic),
            "generated_context_too_generic",
        )


if __name__ == "__main__":
    unittest.main()
