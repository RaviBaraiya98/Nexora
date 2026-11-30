"""Exact-match lookup for question-aware reference context."""

from __future__ import annotations

import csv
from functools import lru_cache
from pathlib import Path


QUESTION_KNOWLEDGE_PATH = (
    Path(__file__).resolve().parents[2]
    / "datasets"
    / "nexora"
    / "question_aware_v2"
    / "data"
    / "question_knowledge.csv"
)
CONTEXT_COLUMNS = (
    "domain",
    "topic",
    "question_intent",
    "reference_answer",
    "expected_concepts",
)


def _normalize_exact_question(question: str) -> str:
    return " ".join(question.split()).casefold()


@lru_cache(maxsize=1)
def _load_context_index() -> tuple[dict[str, dict[str, str]], frozenset[str]]:
    context_by_question: dict[str, dict[str, str]] = {}
    ambiguous_questions: set[str] = set()

    with QUESTION_KNOWLEDGE_PATH.open(
        encoding="utf-8-sig",
        newline="",
    ) as source:
        for row in csv.DictReader(source):
            question = row.get("question", "")
            normalized = _normalize_exact_question(question)
            context = {
                column: row.get(column, "").strip()
                for column in CONTEXT_COLUMNS
            }
            if not normalized or any(not value for value in context.values()):
                continue
            if normalized in context_by_question:
                ambiguous_questions.add(normalized)
            else:
                context_by_question[normalized] = context

    return context_by_question, frozenset(ambiguous_questions)


def lookup_exact_question_context(question: str) -> dict[str, str] | None:
    """Return context only for a unique exact question-text match."""
    if not isinstance(question, str) or not question.strip():
        return None

    normalized = _normalize_exact_question(question.strip())
    context_by_question, ambiguous_questions = _load_context_index()
    if normalized in ambiguous_questions:
        return None
    context = context_by_question.get(normalized)
    return dict(context) if context else None
