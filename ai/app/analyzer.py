
import logging
import re

from .model_predictor import predict_answer_quality
from .question_aware_predictor import predict_question_aware_answer
from .question_context import CONTEXT_COLUMNS, lookup_exact_question_context
from .question_context_validation import validate_generated_context
from .schemas import AnalyzeRequest, AnalysisResponse, Model2Evaluation

logger = logging.getLogger(__name__)


# Each topic has concepts to look for, common alternative wording,
# and recommendations relevant to that topic.
TOPICS = [
    {
        "name": "stack and heap memory",
        "match": ["stack", "heap", "memory allocation"],
        "concepts": [
            ("stack memory", ["stack memory", "call stack", "stack frame", "local variables"]),
            ("heap allocation", ["heap memory", "heap allocation", "dynamically allocated"]),
            ("lifetime and management", ["garbage collection", "garbage-collected", "deallocation", "lifetime"]),
            ("access and performance", ["stack is faster", "faster access", "allocation overhead"]),
        ],
        "recommendations": [
            "Explain stack frames and function calls",
            "Review heap allocation and garbage collection",
        ],
    },
    {
        "name": "Python 2 versus Python 3",
        "match": ["python 2", "python 3", "differences between python"],
        "concepts": [
            ("print function", ["print()", "print function"]),
            ("division behavior", ["true division", "integer division", "floor division"]),
            ("string and Unicode behavior", ["unicode", "utf-8", "bytes", "string"]),
            ("Python 2 end of life", ["end-of-life", "end of life", "unsupported", "2020"]),
        ],
        "recommendations": [
            "Review Python 3 division and string behavior",
            "Practice a short Python 2 versus Python 3 comparison",
        ],
    },
    {
        "name": "SQL versus NoSQL",
        "match": ["sql and nosql", "sql vs nosql", "sql or nosql", "relational and non-relational"],
        "concepts": [
            ("relational tables", ["relational", "tables", "rows and columns"]),
            ("schema flexibility", ["schema", "flexible schema", "document model"]),
            ("relationships and queries", ["joins", "relationships", "sql queries"]),
            ("scaling and trade-offs", ["horizontal scaling", "vertical scaling", "trade-off", "consistency"]),
        ],
        "recommendations": [
            "Compare relational and document data models",
            "Explain when SQL or NoSQL is the better fit",
        ],
    },
    {
        "name": "array versus linked list",
        "match": ["array and linked list", "array vs linked list", "array or linked list"],
        "concepts": [
            ("memory layout", ["contiguous", "non-contiguous", "memory locations"]),
            ("access complexity", ["random access", "o(1)", "o(n)", "sequential access"]),
            ("insertion and deletion", ["insertion", "deletion", "insertions", "deletions"]),
            ("memory overhead", ["pointers", "pointer", "node overhead", "extra memory"]),
        ],
        "recommendations": [
            "Practice array and linked-list time complexities",
            "Compare insertion, deletion, and access costs",
        ],
    },
    {
        "name": "binary search tree versus hash table",
        "match": ["binary search tree", "hash table", "bst vs hash"],
        "concepts": [
            ("tree ordering", ["ordered", "sorted", "inorder traversal", "range query"]),
            ("hashing", ["hash function", "hashing", "hash collision"]),
            ("lookup complexity", ["o(log n)", "o(1)", "average time", "worst case"]),
            ("trade-offs", ["ordering", "range queries", "collision handling"]),
        ],
        "recommendations": [
            "Review hash collisions and average versus worst-case lookup",
            "Practice BST traversal and balancing",
        ],
    },
    {
        "name": "sorting algorithms",
        "match": ["sorting algorithm", "sorting algorithms", "sort an array"],
        "concepts": [
            ("time complexity", ["time complexity", "o(n log n)", "o(n^2)", "o(n2)"]),
            ("space complexity", ["space complexity", "in-place", "auxiliary space"]),
            ("stability", ["stable sort", "stability"]),
            ("algorithm trade-offs", ["merge sort", "quick sort", "heap sort", "insertion sort"]),
        ],
        "recommendations": [
            "Compare merge sort, quicksort, and insertion sort",
            "Review stability, auxiliary space, and worst-case complexity",
        ],
    },
    {
        "name": "monolith versus microservices",
        "match": ["monolithic", "microservices", "microservice architecture"],
        "concepts": [
            ("deployment structure", ["single deployment", "independent deployment", "independently deploy"]),
            ("scaling", ["scale independently", "independent scaling", "horizontal scaling"]),
            ("operational complexity", ["operational complexity", "distributed systems", "network latency"]),
            ("data and failure trade-offs", ["service failure", "distributed transaction", "data consistency"]),
        ],
        "recommendations": [
            "Compare deployment and scaling requirements",
            "Review service communication and distributed-system failure modes",
        ],
    },
]

def contains_term(text: str, term: str) -> bool:
    """Match phrases and common singular/plural variations."""
    words = term.lower().split()
    patterns = []

    for word in words:
        escaped = re.escape(word)

        if word.endswith("s") and len(word) > 3:
            patterns.append(f"(?:{escaped}|{re.escape(word[:-1])})")
        else:
            patterns.append(f"{escaped}s?")

    pattern = r"(?<!\w)" + r"\s+".join(patterns) + r"(?!\w)"
    return re.search(pattern, text.lower()) is not None

def detect_topic(question: str):
    text = question.lower()
    for topic in TOPICS:
        if any(contains_term(text, phrase) for phrase in topic["match"]):
            return topic
    return None


def unique(items):
    return list(dict.fromkeys(items))


def _valid_supplied_context(
    context: dict[str, object] | None,
) -> dict[str, str] | None:
    if not isinstance(context, dict):
        return None

    values = {field: context.get(field) for field in CONTEXT_COLUMNS}
    if not all(
        isinstance(value, str) and value.strip()
        for value in values.values()
    ):
        return None
    return {field: value.strip() for field, value in values.items()}


def _model2_input(
    request: AnalyzeRequest,
    context: dict[str, str],
) -> dict[str, str]:
    return {
        "domain": context["domain"],
        "topic": context["topic"],
        "question": request.question.strip(),
        "question_intent": context["question_intent"],
        "candidate_answer": request.answer.strip(),
        "reference_answer": context["reference_answer"],
        "expected_concepts": context["expected_concepts"],
    }


def deterministic_analysis(request: AnalyzeRequest) -> AnalysisResponse:
    question = request.question.strip()
    answer = request.answer.strip()
    answer_lower = answer.lower()
    words = re.findall(r"\b[\w+#.-]+\b", answer_lower)
    word_count = len(words)

    topic = detect_topic(question)
    detected = []
    missing = []
    recommendations = []

    if topic:
        for label, aliases in topic["concepts"]:
            if any(contains_term(answer_lower, alias) for alias in aliases):
                detected.append(label)
            else:
                missing.append(label)

        coverage = round(100 * len(detected) / len(topic["concepts"]))
        if missing and topic["recommendations"]:
            recommendation = topic["recommendations"][0]
            recommendations = [
                f"{recommendation}; focus on {', '.join(missing[:2])}."
            ]
        elif topic["recommendations"]:
            recommendations = [topic["recommendations"][1]]

        # This is a heuristic based on topic-concept overlap, not a
        # trained or validated measure of true technical correctness.
        relevance = min(95, max(20, round(35 + coverage * 0.60)))
        source = "deterministic-topic-rules"
    else:
        # Do not invent topic-specific missing concepts when the question
        # does not match a supported topic.
        coverage = 0
        relevance = 0
        source = "deterministic-unknown-topic"
        missing = []
        recommendations = []

    sentence_count = len([part for part in re.split(r"[.!?]+", answer) if part.strip()])
    has_explanation = any(
        phrase in answer_lower
        for phrase in ["because", "whereas", "however", "for example", "therefore", "which means"]
    )
    has_comparison = any(
        phrase in answer_lower
        for phrase in ["whereas", "while", "compared with", "in contrast", "on the other hand"]
    )

    structure = min(
        95,
        35 + min(word_count, 50) + (10 if sentence_count >= 2 else 0)
        + (10 if has_explanation else 0),
    )
    communication = min(
        95,
        45 + min(word_count, 40) + (10 if sentence_count >= 2 else 0),
    )

    strengths = []
    weaknesses = []

    if topic:
        if detected:
            strengths.append(f"Addresses: {', '.join(detected[:3])}.")
        if has_explanation:
            focus = detected[0] if detected else topic["name"]
            strengths.append(f"Uses explanatory wording about {focus}.")
        if has_comparison:
            strengths.append(f"Compares concepts related to {topic['name']}.")

        if word_count < 12:
            focus = missing[0] if missing else topic["name"]
            weaknesses.append(f"Add detail explaining {focus}.")
        if missing:
            weaknesses.append(
                f"Expected concepts not detected: {', '.join(missing[:3])}."
            )
        if not has_explanation:
            focus = missing[0] if missing else topic["name"]
            weaknesses.append(
                f"Explain why {focus} matters to {topic['name']}."
            )
        if not weaknesses:
            weaknesses.append(
                f"Test {topic['name']} with a concrete example."
            )

    return AnalysisResponse(
        technical_relevance=relevance,
        concept_coverage=coverage,
        answer_structure=structure,
        communication=communication,
        detected=detected or (["No expected concepts recognized"] if topic else []),
        missing=missing,
        strengths=unique(strengths),
        weaknesses=unique(weaknesses),
        recommendations=unique(recommendations),
        source=source,
    )


async def analyze_answer(request: AnalyzeRequest) -> AnalysisResponse:
    # This version intentionally uses the topic-aware fallback. The existing
    # hosted-analysis implementation can be reintroduced after separate testing.
    result = deterministic_analysis(request)

    # Keep the existing ML prediction separate from rubric-style feedback.
    try:
        score = predict_answer_quality(request.answer)
    except Exception as error:
        logger.warning("Experimental ML prediction unavailable: %s", error)
        score = None

    model2_evaluation = Model2Evaluation()
    context = _valid_supplied_context(request.question_context)
    context_source = request.question_context_source or (
        "question_record" if context else None
    )
    context_status = request.question_context_status
    context_failure_reason = request.question_context_reason
    if request.question_context is not None and context is None:
        context_failure_reason = context_failure_reason or (
            "generated_context_incomplete"
            if request.question_context_source in {
                "configured_provider",
                "gemini_generated",
            }
            else "reference_context_invalid"
        )

    if context and context_source in {
        "approved_question_context",
        "configured_provider",
        "gemini_generated",
    }:
        if not request.question_id or not request.question_context_question_id:
            context = None
            context_failure_reason = "context_identity_missing"
        elif request.question_id != request.question_context_question_id:
            context = None
            context_failure_reason = "context_identity_mismatch"

    if context and context_source in {"configured_provider", "gemini_generated"}:
        if context_status != "generated_unreviewed":
            context = None
            context_failure_reason = "generated_context_status_invalid"
    if context and context_source == "approved_question_context":
        if context_status != "approved":
            context = None
            context_failure_reason = "approved_context_status_invalid"

    if context and context_source in {"configured_provider", "gemini_generated"}:
        generated_context = {
            **context,
            "expected_concepts": context["expected_concepts"],
        }
        context_failure_reason = validate_generated_context(
            request.question,
            generated_context,
        )
        if context_failure_reason:
            context = None

    try:
        if context is None:
            exact_context = lookup_exact_question_context(request.question)
            if exact_context is not None:
                context = exact_context
                context_source = "exact_question_knowledge"
                context_status = "dataset_unreviewed"
                context_failure_reason = None
    except Exception:
        logger.exception("Question reference context lookup failed")
        model2_evaluation = Model2Evaluation(
            status="unavailable",
            reason="reference_context_lookup_failed",
        )

    if model2_evaluation.reason is None:
        if context is None:
            model2_evaluation = Model2Evaluation(
                status="unavailable",
                reason=context_failure_reason or "reference_context_unavailable",
            )
        else:
            try:
                scores = predict_question_aware_answer(
                    _model2_input(request, context)
                )
                model2_evaluation = Model2Evaluation(
                    status="available",
                    context_source=context_source,
                    context_status=context_status,
                    scores=scores,
                )
            except FileNotFoundError:
                logger.warning("Question-aware model artifact is unavailable")
                model2_evaluation = Model2Evaluation(
                    status="unavailable",
                    reason="model_artifact_unavailable",
                )
            except Exception:
                logger.exception("Question-aware evaluation failed; omitting Model 2 scores")
                model2_evaluation = Model2Evaluation(
                    status="unavailable",
                    reason="model_inference_failed",
                )

    return result.model_copy(
        update={
            "question_id": request.question_id,
            "predicted_answer_quality_score": score,
            "model1_status": "available" if score is not None else "unavailable",
            "model2_evaluation": model2_evaluation,
        }
    )
