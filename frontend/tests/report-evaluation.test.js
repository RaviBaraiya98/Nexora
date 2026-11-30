import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getModelEvaluationSummary,
  MODEL2_METRICS,
} from '../src/pages/Reports/report-evaluation.js'

test('Model 2 report labels map to the seven unmodified predictor output names', () => {
  const scores = {
    technical_correctness: 41,
    concept_coverage: 52,
    completeness: 63,
    question_relevance: 74,
    answer_structure: 85,
    clarity: 96,
    overall_score: 57,
  }
  assert.deepEqual(MODEL2_METRICS.map(([, key]) => key), [
    'technical_correctness',
    'concept_coverage',
    'completeness',
    'question_relevance',
    'answer_structure',
    'clarity',
    'overall_score',
  ])
  assert.deepEqual(MODEL2_METRICS.map(([, key]) => scores[key]), [
    41, 52, 63, 74, 85, 96, 57,
  ])
})

test('historical reports without Model 2 retain Model 1 and show Model 2 unavailable', () => {
  const summary = getModelEvaluationSummary([
    { analysis: { predicted_answer_quality_score: 72 } },
    { analysis: { predicted_answer_quality_score: 84 } },
  ])

  assert.equal(summary.model1Average, 78)
  assert.equal(summary.model2Average, null)
})

test('Model 1 and Model 2 averages remain separate', () => {
  const summary = getModelEvaluationSummary([
    {
      analysis: {
        predicted_answer_quality_score: 70,
        model2_evaluation: {
          status: 'available',
          scores: { overall_score: 60 },
        },
      },
    },
    {
      analysis: {
        predicted_answer_quality_score: 90,
        model2_evaluation: {
          status: 'unavailable',
          reason: 'context_provider_not_configured',
        },
      },
    },
  ])

  assert.equal(summary.model1Average, 80)
  assert.equal(summary.model2Average, 60)
})
