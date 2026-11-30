export const MODEL2_METRICS = [
  ['Technical correctness', 'technical_correctness'],
  ['Concept coverage', 'concept_coverage'],
  ['Completeness', 'completeness'],
  ['Question relevance', 'question_relevance'],
  ['Answer structure', 'answer_structure'],
  ['Clarity', 'clarity'],
  ['Overall score', 'overall_score'],
]

function finiteScore(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
    ? Number(value)
    : null
}

function averageScore(values) {
  const scores = values.map(finiteScore).filter((value) => value !== null)
  return scores.length
    ? scores.reduce((sum, value) => sum + value, 0) / scores.length
    : null
}

export function getModelEvaluationSummary(answers) {
  return {
    model1Average: averageScore(
      answers.map((item) => item.analysis?.predicted_answer_quality_score)
    ),
    model2Average: averageScore(
      answers
        .filter((item) => item.analysis?.model2_evaluation?.status === 'available')
        .map((item) => item.analysis.model2_evaluation.scores?.overall_score)
    ),
  }
}
