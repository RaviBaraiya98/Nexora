"""Shared question-aware feature formatting for Model 2."""

from __future__ import annotations

from collections.abc import Mapping


INPUT_COLUMNS = (
    "domain",
    "topic",
    "question",
    "question_intent",
    "candidate_answer",
    "reference_answer",
    "expected_concepts",
)


def format_model_input(record: Mapping[str, object]) -> str:
    """Build the structured text representation used by training and inference."""
    missing = [column for column in INPUT_COLUMNS if column not in record]
    if missing:
        raise ValueError(f"Missing required Model 2 input fields: {missing}")

    non_string = [
        f"{column} ({type(record[column]).__name__})"
        for column in INPUT_COLUMNS
        if not isinstance(record[column], str)
    ]
    if non_string:
        raise ValueError(
            "Model 2 input fields must be strings; invalid fields: "
            f"{non_string}"
        )

    empty = [
        column
        for column in INPUT_COLUMNS
        if not record[column].strip()
    ]
    if empty:
        raise ValueError(f"Model 2 input fields must not be empty: {empty}")

    return "\n".join(
        f"{column.replace('_', ' ').title()}: {record[column].strip()}"
        for column in INPUT_COLUMNS
    )
