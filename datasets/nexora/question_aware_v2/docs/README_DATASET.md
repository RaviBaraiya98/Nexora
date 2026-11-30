# Nexora Question-Aware Answer Evaluation Dataset v2

## What this dataset is
An original, English-language synthetic corpus for prototyping Nexora's second model: question-aware interview answer evaluation. It contains question-specific reference knowledge, expected concepts, candidate answer variants, six rubric dimensions, missing-concept indicators, misconception flags, and feedback.

## Contents
- `data/question_knowledge.csv`: one record per question, with question intent, reference answer, expected concepts, example, misconception, and metadata.
- `data/synthetic_answer_evaluations.csv`: candidate answers and synthetic rubric labels.
- `data/human_review_template.csv`: empty schema for collecting independent human ratings.
- `docs/dataset_quality_report.json`: counts, split policy, intended use, and limitations.
- `docs/question_split_manifest.json`: frozen question IDs for each predefined split.
- `docs/source_register.csv`: provenance record.
- `scripts/validate_dataset.py`: integrity and leakage checks.

## Important: synthetic does not mean ground truth
All candidate answers and labels are synthetic and rule-assigned. The scores are useful for testing the data pipeline and building a prototype, but they are NOT independent human judgments. A model trained on these labels can learn the generator's patterns. Do not present test metrics from this corpus as proof of real-world interview evaluation quality.

## Dataset size and split
- Questions: 390
- Candidate answer records: 19500
- Concepts: 78
- Domains: 11
- Each question: 50 answer records
- Train / validation / test: 13650 / 2900 / 2950 answer records
- Split is grouped by `question_id`; no question appears across multiple splits.
- `scripts/validate_dataset.py` checks exact question membership against the frozen manifest.

## Intended second-model task
Input: interview question + candidate answer + reference answer / expected concepts.
Targets: technical correctness, concept coverage, completeness, question relevance, answer structure, clarity, and overall score.
The model should support evidence-based feedback and should be able to abstain or request review when reference knowledge is missing or ambiguous.

## Recommended implementation order
1. Load `question_knowledge.csv` and retrieve the exact question/reference context for each response.
2. Build a transparent rubric baseline using expected-concept evidence and contradiction/misconception checks.
3. Evaluate simple lexical and embedding baselines using the grouped question split.
4. Compare every learned model against a mean/majority baseline and report MAE/RMSE per dimension.
5. Add independently human-rated examples using `human_review_template.csv`; adjudicate disagreements.
6. Only then consider the model suitable for meaningful real-world evaluation.

## Keep the existing first model separate
This dataset is for the question-aware second model. Do not overwrite or replace `ai/models/answer_quality_v2.joblib` or its training pipeline.
