"""Conservative relevance checks for unreviewed generated contexts."""

from __future__ import annotations

import re
from collections.abc import Mapping


_STOP_WORDS = {
    "about", "after", "also", "and", "are", "between", "can", "describe",
    "difference", "different", "does", "explain", "for", "from", "give",
    "how", "into", "its", "more", "most", "that", "the", "their", "them",
    "then", "there", "these", "they", "this", "those", "through", "what",
    "when", "where", "which", "while", "with", "would", "why", "you",
}
_PLACEHOLDERS = {
    "general", "general technology", "n a", "n/a", "na", "not available",
    "not known", "technical", "technical question", "unknown",
}


def _terms(value: str) -> set[str]:
    return {
        term.strip(".")
        for term in re.findall(r"[a-z0-9+#.]+", value.casefold())
        if len(term.strip(".")) > 2 and term.strip(".") not in _STOP_WORDS
    }


def validate_generated_context(
    question: str,
    context: Mapping[str, str],
) -> str | None:
    """Return a rejection reason for obvious low-relevance generated context.

    These lexical checks are a conservative filter, not evidence of factual
    correctness. Generated contexts remain explicitly unreviewed.
    """
    required = (
        "domain",
        "topic",
        "question_intent",
        "reference_answer",
        "expected_concepts",
    )
    if any(
        not isinstance(context.get(field), str) or not context[field].strip()
        for field in required
    ):
        return "generated_context_incomplete"

    domain = context["domain"].strip().casefold()
    topic = context["topic"].strip().casefold()
    intent = context["question_intent"].strip()
    reference = context["reference_answer"].strip()
    if (
        len(domain) < 3
        or len(domain) > 100
        or len(topic) < 3
        or len(topic) > 160
        or len(intent) < 8
        or len(intent) > 500
        or len(reference) < 30
        or len(reference) > 5000
        or domain in _PLACEHOLDERS
        or topic in _PLACEHOLDERS
    ):
        return "generated_context_too_generic"

    question_terms = _terms(question)
    reference_terms = _terms(reference)
    topic_terms = _terms(context["topic"])
    intent_terms = _terms(intent)
    concepts = [
        concept.strip()
        for concept in re.split(r"\s*\|\s*|\s*;\s*", context["expected_concepts"])
        if concept.strip()
    ]
    if (
        len(concepts) < 2
        or len(concepts) > 12
        or any(len(concept) > 160 for concept in concepts)
    ):
        return "generated_context_incomplete"
    if len(reference_terms) < 5 or not question_terms:
        return "generated_context_not_specific"
    if not question_terms.intersection(reference_terms):
        return "reference_answer_not_relevant"
    if topic_terms and not topic_terms.intersection(question_terms | reference_terms):
        return "reference_answer_not_relevant"
    if not intent_terms.intersection(question_terms | topic_terms | reference_terms):
        return "generated_context_not_specific"

    if any(
        not _terms(concept).intersection(reference_terms)
        for concept in concepts
    ):
        return "expected_concepts_not_relevant"

    return None
