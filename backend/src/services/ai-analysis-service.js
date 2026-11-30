const { aiServiceUrl } = require('../config/env')

async function analyzeAnswer({
  company,
  role,
  question,
  answer,
  questionId,
  questionContext,
  questionContextSource,
  questionContextStatus,
  questionContextReason,
}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)

  try {
    const body = { company, role, question, answer }
    if (questionId) body.question_id = String(questionId)
    if (questionContext) body.question_context = questionContext
    if (questionContext) {
      if (questionId) body.question_context_question_id = String(questionId)
      body.question_context_source = questionContextSource
      body.question_context_status = questionContextStatus
    }
    if (questionContextReason) {
      body.question_context_reason = questionContextReason
    }

    const response = await fetch(`${aiServiceUrl}/v1/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(`AI service returned HTTP ${response.status}`)
    }

    return await response.json()
  } finally {
    clearTimeout(timeout)
  }
}

module.exports = { analyzeAnswer }