const assert = require('node:assert/strict')
const { test } = require('node:test')
const { analyzeAnswer } = require('../src/services/ai-analysis-service')

test('forwards question context as an optional AI request field', async () => {
  const originalFetch = global.fetch
  let requestBody
  global.fetch = async (url, options) => {
    requestBody = JSON.parse(options.body)
    return { ok: true, json: async () => ({ status: 'ok' }) }
  }

  try {
    const context = {
      domain: 'Software Engineering',
      topic: 'Databases',
      question_intent: 'definition',
      reference_answer: 'A reference answer',
      expected_concepts: 'redundancy, integrity',
    }
    const response = await analyzeAnswer({
      company: 'Nexora',
      role: 'Developer',
      question: 'What is normalization?',
      answer: 'It reduces redundancy.',
      questionContext: context,
    })

    assert.deepEqual(response, { status: 'ok' })
    assert.deepEqual(requestBody.question_context, context)
  } finally {
    global.fetch = originalFetch
  }
})

test('forwards the exact Question ID and context provenance to the AI service', async () => {
  const originalFetch = global.fetch
  let requestBody
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body)
    return { ok: true, json: async () => ({ status: 'ok' }) }
  }

  try {
    await analyzeAnswer({
      company: 'Nexora',
      role: 'Developer',
      question: 'What is normalization?',
      answer: 'It reduces redundancy.',
      questionId: 'question-record-42',
      questionContext: {
        domain: 'Software Engineering',
        topic: 'Databases',
        question_intent: 'definition',
        reference_answer: 'Normalization reduces redundancy.',
        expected_concepts: 'redundancy | integrity',
      },
      questionContextSource: 'approved_question_context',
      questionContextStatus: 'approved',
    })

    assert.equal(requestBody.question_id, 'question-record-42')
    assert.equal(requestBody.question_context_question_id, 'question-record-42')
    assert.equal(requestBody.question_context_source, 'approved_question_context')
    assert.equal(requestBody.question_context_status, 'approved')
  } finally {
    global.fetch = originalFetch
  }
})

test('keeps the existing request payload when context is unavailable', async () => {
  const originalFetch = global.fetch
  let requestBody
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body)
    return { ok: true, json: async () => ({ status: 'ok' }) }
  }

  try {
    await analyzeAnswer({
      company: 'Nexora',
      role: 'Developer',
      question: 'What is normalization?',
      answer: 'It reduces redundancy.',
    })
    assert.deepEqual(Object.keys(requestBody).sort(), [
      'answer',
      'company',
      'question',
      'role',
    ])
  } finally {
    global.fetch = originalFetch
  }
})
