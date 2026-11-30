from typing import Any, Literal

from pydantic import BaseModel, Field


ContextUnavailableReason = Literal[
    "question_identity_unavailable",
    "approved_context_stale",
    "cached_context_invalid",
    "context_store_unavailable",
    "ambiguous_question_knowledge",
    "question_knowledge_unavailable",
    "context_provider_not_configured",
    "context_provider_failed",
    "generated_context_incomplete",
    "generated_context_too_generic",
    "generated_context_not_specific",
    "generated_context_status_invalid",
    "approved_context_status_invalid",
    "generated_reference_answer_reused",
    "gemini_not_configured",
    "gemini_rate_limited",
    "gemini_timeout",
    "gemini_unavailable",
    "gemini_invalid_response",
    "reference_answer_not_relevant",
    "expected_concepts_not_relevant",
    "context_identity_missing",
    "context_identity_mismatch",
    "context_lookup_failed",
    "reference_context_invalid",
]


class AnalyzeRequest(BaseModel):
    company: str = Field(min_length=2)
    role: str = Field(min_length=2)
    question: str = Field(min_length=2)
    answer: str = Field(min_length=1)
    question_id: str | None = None
    question_context: Any = None
    question_context_question_id: str | None = None
    question_context_source: Literal[
        "approved_question_context",
        "exact_question_knowledge",
        "configured_provider",
        "gemini_generated",
        "question_record",
    ] | None = None
    question_context_status: Literal[
        "approved",
        "dataset_unreviewed",
        "generated_unreviewed",
    ] | None = None
    question_context_reason: ContextUnavailableReason | None = None


class Model2Evaluation(BaseModel):
    status: Literal["available", "unavailable"] = "unavailable"
    reason: str | None = None
    context_source: Literal[
        "approved_question_context",
        "exact_question_knowledge",
        "configured_provider",
        "gemini_generated",
        "question_record",
    ] | None = None
    context_status: Literal[
        "approved",
        "dataset_unreviewed",
        "generated_unreviewed",
    ] | None = None
    scores: dict[str, float] | None = None
    note: str = (
        "Experimental model trained on synthetic rule-assigned labels; "
        "not validated for real-world interview scoring."
    )


class AnalysisResponse(BaseModel):
    question_id: str | None = None
    technical_relevance: int
    concept_coverage: int
    answer_structure: int
    communication: int
    detected: list[str]
    missing: list[str]
    strengths: list[str]
    weaknesses: list[str]
    recommendations: list[str]
    source: str
    # Experimental score; not a validated real-world interview score.
    predicted_answer_quality_score: float | None = None
    model1_status: Literal["available", "unavailable"] = "unavailable"
    model2_evaluation: Model2Evaluation = Field(default_factory=Model2Evaluation)
