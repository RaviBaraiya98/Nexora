# Question-Aware Interview Answer Evaluation — Model 2

## Purpose and relationship to Model 1

Model 1 (`ai/models/answer_quality_v2.joblib`) scores answer text without the
specific question's expected context. This separate Model 2 baseline combines
the question, its intent and domain, the reference answer and expected concepts
with the candidate answer. It predicts seven rubric dimensions instead of
scoring answer text alone. Model 1 and its training pipeline are not modified,
and Model 2 is added as an independent optional evaluation in the existing
`/v1/analyze` workflow. Its scores remain separate from Model 1 and the existing
deterministic analysis.

## Dataset and limitations

Training uses
`datasets/nexora/question_aware_v2/data/synthetic_answer_evaluations.csv`.
The 19,500 answer records cover 390 questions. The predefined question-level
splits contain:

| Split | Questions | Answer records |
| --- | ---: | ---: |
| Training | 273 | 13,650 |
| Validation | 58 | 2,900 |
| Testing | 59 | 2,950 |

Question membership is frozen in
`datasets/nexora/question_aware_v2/docs/question_split_manifest.json`. Both the
dataset validator and Model 2 training validation compare question IDs against
this manifest, not only split counts and cross-split overlap.

Every label is synthetic and assigned by rules (`synthetic_rule_assigned`);
none is human-labelled. The held-out test metrics therefore measure performance
on generated labels, not verified real-world interview evaluation or human
judgment. The synthetic answers and labels may share generator patterns, and
the English-only dataset is not representative of the full range of candidate
responses. Do not interpret these metrics as proof of accuracy or readiness for
high-stakes use.

## Inputs and outputs

The model's structured text representation includes exactly these input
fields, in this order:

1. `domain`
2. `topic`
3. `question`
4. `question_intent`
5. `candidate_answer`
6. `reference_answer`
7. `expected_concepts`

The outputs are `technical_correctness`, `concept_coverage`, `completeness`,
`question_relevance`, `answer_structure`, `clarity`, and `overall_score`, each
on a 0–100 scale. IDs, split labels, provenance, and target-derived fields are
not predictive inputs.

Context preparation follows this priority:

1. Approved `QuestionEvaluationContext` for the exact MongoDB `questionId`,
   provided its saved question-text hash still matches.
2. A unique exact question-text match in `question_knowledge.csv` (case and
   whitespace normalized; no keyword or fuzzy matching). Dataset context is
   cached as unreviewed in the separate `QuestionEvaluationContext` collection.
3. If neither source is available, the optional Google Gemini provider can
   prepare context for a new question when `GEMINI_API_KEY` is configured.

Gemini output must include domain, topic, question intent, reference answer,
and expected concepts. The backend validates required fields and conservative
relevance checks before caching or Model 2 inference. Generated context is
marked `gemini_generated` / `generated_unreviewed`; these checks can reject
incomplete, generic, or obviously unrelated content, but cannot establish
factual correctness. Successful generated context is cached by the exact
question ID and question-text hash. Approved records are never overwritten.
If configuration, generation, validation, or storage fails, Model 2 returns an
unavailable reason; Model 1 and deterministic analysis continue independently.

## Training and evaluation

The pipeline validates required columns, values, synthetic provenance, exact
split sizes, and question-level isolation. It fits word-level TF-IDF only on
training data, evaluates Ridge regression with a small alpha grid on the
validation set, then refits the chosen configuration on training plus
validation data. The test set remains excluded from selection and is evaluated
once after final fitting. Predictions are bounded to 0–100 before reporting.

For each output, `metrics.json` reports MAE, RMSE, and R², as well as macro
averages over the outputs. It also reports the same metrics for a baseline that
predicts each output's training-split mean. Negative R² and weak performance
are reported without being hidden. This baseline does not provide a real-world
accuracy estimate either.

Run from the repository root:

```powershell
python ai\training\train_question_aware_v2.py
```

## Artifacts and inference

Training saves the following separate outputs to
`ai/models/question_aware_v2/`:

- `question_aware_v2.joblib`: fitted vectorizer and multi-output estimator
- `metrics.json`: per-output test metrics and mean-baseline comparison
- `metadata.json`: dataset, split, feature and synthetic-data details
- `test_predictions.csv`: per-record held-out predictions for error analysis

The AI service uses
`ai.app.question_aware_predictor.predict_question_aware_answer` when complete
reference context is available. Model 2 failures are isolated from the existing
analysis response. The exact MongoDB Question ID travels through the interview
snapshot, answer, AI request/response, and report answer item. The ID is not a
predictive feature. Model 2 context provenance and review status are returned
separately from its seven scores. The standalone inference function raises a
clear error for missing fields or a missing/invalid artifact rather than
returning a fabricated score. Example:

```python
from ai.app.question_aware_predictor import predict_question_aware_answer

scores = predict_question_aware_answer({
    "domain": "Software Engineering",
    "topic": "Databases",
    "question": "What is database normalization?",
    "question_intent": "Assess understanding of relational data design",
    "candidate_answer": "Normalization organizes data to reduce duplication.",
    "reference_answer": "Normalization structures relational tables to reduce redundancy and improve integrity.",
    "expected_concepts": "redundancy, table structure, data integrity",
})
print(scores)
```

## Context preparation for interview questions

The backend tries these sources in order:

1. Approved `QuestionEvaluationContext` for the exact MongoDB `questionId`,
   provided its saved question-text hash still matches.
2. A complete, unique exact-text entry from `question_knowledge.csv`, stored in
   the sidecar collection as unreviewed dataset context.
3. Google Gemini, configured by the backend at startup when `GEMINI_API_KEY`
   is present. It implements `generate({ questionId, question, metadata })`.
   Provider output is validated and cached against the exact question ID; the
   cache has a unique `questionId` index and coalesces concurrent requests in
   one process.

The sidecar stores source, generation/approval status, provider provenance,
validation checks, and question/reference hashes. Failed or invalid generation
is not cached as usable context. Stale unreviewed context can be refreshed;
stale approved context is rejected and never overwritten automatically.
Question imports do not write to this sidecar.

The generated-context validator checks required fields, rejects generic
placeholders, requires question terms to overlap the reference answer, checks
that the topic relates to the question or answer, requires each expected
concept to occur in the reference text, and rejects a provider answer
already used for another question. These are conservative relevance checks,
not a factual verification mechanism or a confidence score. Gemini context is
an AI-generated aid, not human-reviewed ground truth. Without an API key,
context preparation uses only approved and exact dataset context; otherwise
Model 2 returns an explicit unavailable reason.

## Gemini interview feedback

When an interview report is saved, the backend queues optional Gemini feedback
in a background job. Each answer is analyzed in a separate call using its
complete answer text, original question, Model 1 result, that answer's Model 2
dimensions, deterministic analysis, and that exact question's context
provenance. The request includes the interview ID, answer ID, and original
question ID to preserve pairing; these identifiers are not predictive features.
The report stores answers in interview-question order and includes the saved
answer and interview-question IDs.

Feedback uses strict structured JSON and validation. Strengths and technical
weaknesses require a verbatim quote from that answer; unsupported quotes are
discarded. Missing concepts require approved context, must belong to that
question's expected-concepts list, and must be absent from the candidate's
answer. Generated or exact-dataset context is marked unreviewed and is not
treated as verified ground truth. Scores remain separate, unchanged model
predictions; Gemini cannot modify or recalculate them. Written clarity and
structure are not presented as speech or body-language judgments.

After all question feedback attempts, Gemini receives the full question/answer
set and completed question feedback to produce one synthesized interview
summary. Summary evidence is tied to question IDs and checked against the
corresponding answer; technical gaps and repeated misses are restricted to
approved-context results.

Each saved question feedback and summary has a fingerprint over its identity,
answer text, evaluations, context, model, and prompt/schema version. Completed
unchanged items are reused; changed inputs or versions invalidate the cache.
Historical reports without fingerprints are shown as legacy and can be
regenerated with the authenticated
`POST /api/interviews/reports/:interviewId/gemini-feedback/regenerate` route.
The normal retry route remains available for incomplete/unavailable reports.
Regeneration preserves existing Model 1 and Model 2 predictions. Reports with
missing question identity are not sent for per-question Gemini analysis rather
than being paired by fuzzy text matching.

Statuses include `pending`, `processing`, `completed`, `partial`,
`unavailable`, and `stale`. Per-question failures are isolated, saved reports
remain reopenable, and concurrent jobs are guarded by a report claim. Historical
reports using the earlier feedback shape remain displayable and can be
regenerated.

On a Gemini 429, the API client honors a bounded provider `Retry-After` delay
for one retry. If the limit persists, the report job stops making further
Gemini requests, preserves completed items, and marks unfinished feedback for a
later retry instead of continuing to consume quota.

The backend sends interview and answer identifiers, question text, complete
candidate answers, and available evaluation results to Google's Gemini API for
this optional processing. Calls use structured JSON output and `store: false`;
the API key is backend-only and no request is sent when the feature is
unconfigured. Never put the key in frontend configuration or client code.

Configure these values in `backend/.env` (the real env file is ignored by
Git). The backend explicitly loads `backend/.env`; no backend environment
template is used at runtime. The Python AI service does not configure the
backend Gemini provider, so putting the key in `ai/.env` or `ai/.env.example`
will not enable Gemini feedback.

```dotenv
GEMINI_API_KEY=your-google-gemini-api-key
GEMINI_MODEL=gemini-3.1-flash-lite
```

`GEMINI_API_KEY` is optional; without it, Gemini context and feedback report as
unavailable while other evaluation paths continue. `GEMINI_MODEL` is optional
and defaults to `gemini-3.1-flash-lite`.

The existing question bank imported from `datasets/final/questions.json`
remains available and contains 194 records. Those records do not have a
reliable ID/text mapping to the Model 2 knowledge dataset, so missing context
is not assigned to them by fuzzy matching; Model 2 remains unavailable when no
exact approved context exists.

The existing interview-selection pipeline also loads the 390 records from
`datasets/nexora/question_aware_v2/data/question_knowledge.csv`. It preserves
each original dataset question ID and snapshots that record's domain, topic,
intent, reference answer, and expected concepts with the selected interview
question. The candidate-facing question remains separate from this private
evaluation context. Role and job-description tokens influence ranking, and
the dataset's difficulty values are used where they match the existing
easy/medium/hard selector (including `intermediate` as medium). The dataset
does not contain company-specific metadata, so company selection does not
change or imply company-specific question provenance. Duplicate question
identities and normalized question texts are excluded within an interview.

The model was trained on synthetic rule-assigned labels, so complete context
does not make its scores validated real-world judgments.

## Tests and future validation

Run the checks from the repository root:

```powershell
python -m unittest discover -s ai\tests -v
Set-Location backend
npm run check
node --test
Set-Location ..\frontend
node --test
npm run build
npm run lint
Set-Location ..
python datasets\nexora\question_aware_v2\scripts\validate_dataset.py
git diff --check
```

Install backend and frontend dependencies with `npm ci` in each directory.
Install the Python dependencies with `python -m pip install -r ai/requirements.txt`.
To run locally, start the AI service with
`python -m uvicorn ai.app.main:app --host 127.0.0.1 --port 8000`, the backend
with `npm --prefix backend run dev`, and the frontend with
`npm --prefix frontend run dev`. Configure the normal database and application
environment values in addition to the optional Gemini values.

Before using Model 2 for meaningful candidate feedback, collect independently
human-reviewed answers using
`datasets/nexora/question_aware_v2/data/human_review_template.csv`. Reviewers
should score answers without seeing model predictions, use a documented rubric,
and adjudicate disagreements. Validate on question-held-out human-rated data,
report inter-rater agreement and per-domain results, and compare against simple
human and non-ML baselines. Synthetic test metrics must remain clearly
separated from any future human-reviewed evaluation.
