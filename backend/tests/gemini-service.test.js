const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createGeminiService } = require('../src/services/gemini-service')
const { geminiService } = require('../src/services/gemini-service')

const generatedContext = {
  domain: 'Database Systems',
  topic: 'Database transaction isolation',
  question_intent: 'Assess understanding of transaction isolation',
  reference_answer: 'Transaction isolation controls how concurrent transactions see one another. Isolation levels balance consistency, concurrency, and anomalies such as dirty reads and non-repeatable reads.',
  expected_concepts: ['concurrent transactions', 'isolation levels', 'dirty reads'],
}

const validQuestionFeedback = {
  overall_assessment: 'The answer identifies transaction isolation but does not explain its behavior in a concrete example.',
  strengths: [{
    claim: 'Connects isolation with concurrent transactions.',
    evidence: 'Transaction isolation controls concurrent transactions.',
    why_it_matters: 'That identifies the concurrency concern the question is asking about.',
  }],
  missing_concepts: [{
    concept: 'isolation levels',
    expected_basis: 'Isolation levels balance consistency, concurrency, and anomalies.',
    why_it_matters: 'They explain how systems trade consistency against concurrent access.',
  }],
  technical_weaknesses: [{
    issue: 'Does not explain how isolation levels change visibility.',
    evidence: 'Transaction isolation controls concurrent transactions.',
    why_it_matters: 'Without the mechanism, the answer does not explain the practical effect.',
  }],
  answer_structure: {
    assessment: 'The answer states a definition but does not develop it with an example.',
    evidence: 'Transaction isolation controls concurrent transactions.',
  },
  clarity: {
    assessment: 'The statement is understandable but remains broad.',
    evidence: 'Transaction isolation controls concurrent transactions.',
  },
  improvement_suggestions: ['Compare two isolation levels and name one anomaly each can prevent.'],
  better_answer_approach: 'Define isolation first, then compare isolation levels using a concrete concurrency anomaly and its trade-off.',
  example_answer: 'Isolation levels define what concurrent transactions can observe; stricter levels prevent more anomalies but can reduce concurrency.',
  key_takeaway: 'Explain an isolation level through the anomaly it prevents.',
  feedback_confidence: 'moderate',
  context_limitation: '',
  evaluation_limitations: '',
}

const validSummary = {
  overall_performance: 'The candidate shows a foundation in the covered topics but needs more complete technical explanations.',
  strongest_areas: [{
    question_id: 'q1',
    observation: 'Explained the purpose of isolation.',
    evidence: 'Transaction isolation controls concurrent transactions.',
  }],
  weakest_areas: [{
    question_id: 'q2',
    observation: 'Did not explain the mechanism.',
    evidence: 'Transactions run in a database.',
  }],
  question_specific_problems: [{
    question_id: 'q2',
    problem: 'The answer omits a needed mechanism.',
    evidence: 'Transactions run in a database.',
    why_it_matters: 'The question asks how the mechanism operates.',
  }],
  technical_skill_gaps: [{
    concept: 'isolation levels',
    question_ids: ['q1', 'q2'],
  }],
  answer_quality: {
    structure: 'Answers need clearer definitions before examples.',
    clarity: 'Wording is generally understandable.',
    completeness: 'Some mechanisms need more detail.',
    relevance: 'Answers generally address their questions.',
  },
  repeatedly_missed_concepts: [{
    concept: 'isolation levels',
    question_ids: ['q1', 'q2'],
  }],
  improvement_roadmap: {
    priority_1: {
      focus: 'Explain technical mechanisms.',
      actions: ['Define each mechanism, then explain its effect.'],
    },
    priority_2: {
      focus: 'Use examples.',
      actions: ['Connect each explanation to a concrete scenario.'],
    },
    priority_3: {
      focus: 'Review topics.',
      actions: ['Revisit concepts identified in approved-context feedback.'],
    },
  },
  final_assessment: 'Your answers show a useful foundation, with clear opportunities to deepen technical explanations and support them with examples.',
}

function createService(responder, options = {}) {
  const calls = []
  const client = {
    interactions: {
      create: async (request, requestOptions) => {
        calls.push({ request, requestOptions })
        return responder(request, requestOptions, calls.length)
      },
    },
  }
  return {
    calls,
    service: createGeminiService({
      apiKey: 'test-only-not-a-real-key',
      model: 'test-gemini-model',
      client,
      sleep: async () => {},
      ...options,
    }),
  }
}

test('generates validated structured question context using stateless Gemini calls', async () => {
  const { calls, service } = createService(async () => ({
    output_text: JSON.stringify(generatedContext),
  }))

  const result = await service.generate({
    questionId: 'private-question-id',
    question: 'How do transaction isolation levels affect concurrent reads?',
    metadata: { topic: 'Databases' },
  })

  assert.equal(result.providerName, 'Google Gemini')
  assert.equal(result.context.reference_answer, generatedContext.reference_answer)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].request.model, 'test-gemini-model')
  assert.equal(calls[0].request.store, false)
  assert.equal(calls[0].request.response_format.mime_type, 'application/json')
  assert.equal(calls[0].requestOptions.timeout_ms, 15000)
  assert.equal(calls[0].request.input.includes('private-question-id'), false)
})

test('passes the configured GEMINI_MODEL override to the Gemini API client', async () => {
  const configPath = require.resolve('../src/config/env')
  const servicePath = require.resolve('../src/services/gemini-service')
  const previousModel = process.env.GEMINI_MODEL
  const previousConfig = require.cache[configPath]
  const previousService = require.cache[servicePath]
  const requestModels = []
  process.env.GEMINI_MODEL = 'configured-test-gemini-model'

  try {
    delete require.cache[configPath]
    delete require.cache[servicePath]
    const { createGeminiService: createConfiguredService } = require('../src/services/gemini-service')
    const service = createConfiguredService({
      apiKey: 'test-only-not-a-real-key',
      client: {
        interactions: {
          create: async (request) => {
            requestModels.push(request.model)
            return { output_text: JSON.stringify(generatedContext) }
          },
        },
      },
      sleep: async () => {},
    })

    await service.generate({
      questionId: 'question-model-config',
      question: 'How do transaction isolation levels affect concurrent reads?',
    })

    assert.equal(service.model, 'configured-test-gemini-model')
    assert.deepEqual(requestModels, ['configured-test-gemini-model'])
  } finally {
    if (previousModel === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = previousModel
    if (previousConfig) require.cache[configPath] = previousConfig
    else delete require.cache[configPath]
    if (previousService) require.cache[servicePath] = previousService
    else delete require.cache[servicePath]
  }
})

test('rejects incomplete or malformed Gemini context responses', async () => {
  const { service } = createService(async () => ({
    output_text: JSON.stringify({ ...generatedContext, expected_concepts: [] }),
  }))

  await assert.rejects(
    service.generate({
      questionId: 'question-1',
      question: 'How do database transaction isolation levels work?',
    }),
    (error) => error.reason === 'gemini_invalid_response',
  )
})

test('generates context for multiple exact question IDs in one structured request', async () => {
  const inputs = [
    { questionId: 'q1', question: 'How do transaction isolation levels affect reads?' },
    { questionId: 'q2', question: 'How do transactions prevent dirty reads?' },
  ]
  const { calls, service } = createService(async () => ({
    output_text: JSON.stringify({
      contexts: inputs.map((input) => ({
        question_id: input.questionId,
        context: generatedContext,
      })),
    }),
  }))

  const results = await service.generateContextBatch(inputs)

  assert.equal(calls.length, 1)
  assert.deepEqual(results.map((item) => item.questionId), ['q1', 'q2'])
  assert.ok(results.every((item) => item.providerName === 'Google Gemini'))
  assert.ok(calls[0].request.input.includes('"question_id":"q1"'))
})

test('rejects a context batch with mismatched question IDs', async () => {
  const { service } = createService(async () => ({
    output_text: JSON.stringify({
      contexts: [{
        question_id: 'other-question',
        context: generatedContext,
      }],
    }),
  }))

  await assert.rejects(
    service.generateContextBatch([{
      questionId: 'expected-question',
      question: 'How do transaction isolation levels affect reads?',
    }]),
    (error) => error.reason === 'gemini_invalid_response',
  )
})

test('retries rate limits once and returns a safe failure reason', async () => {
  let calls = 0
  const { service } = createService(async () => {
    calls += 1
    throw Object.assign(new Error('Sensitive provider error text'), { status: 429 })
  })

  await assert.rejects(
    service.generate({
      questionId: 'question-1',
      question: 'How do database transaction isolation levels work?',
    }),
    (error) => error.reason === 'gemini_rate_limited'
      && !error.message.includes('Sensitive'),
  )
  assert.equal(calls, 2)
})

test('waits for the provider Retry-After interval before retrying', async () => {
  const delays = []
  const { calls, service } = createService(async (_request, _options, callNumber) => {
    if (callNumber === 1) {
      throw Object.assign(new Error('rate limited'), {
        status: 429,
        headers: { 'retry-after': '7' },
      })
    }
    return { output_text: JSON.stringify(generatedContext) }
  }, {
    sleep: async (delay) => delays.push(delay),
  })

  const result = await service.generate({
    questionId: 'question-1',
    question: 'How do database transaction isolation levels work?',
  })

  assert.equal(result.context.topic, generatedContext.topic)
  assert.deepEqual(delays, [7000])
  assert.equal(calls.length, 2)
})

test('returns unavailable without a configured key and handles timeouts safely', async () => {
  assert.equal(typeof geminiService.isConfigured, 'function')
  const unconfigured = createGeminiService({ apiKey: '' })
  assert.equal(unconfigured.isConfigured(), false)
  await assert.rejects(
    unconfigured.generate({ questionId: 'question-1', question: 'A question?' }),
    (error) => error.reason === 'gemini_not_configured',
  )

  const { service } = createService(async () => {
    throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
  })
  await assert.rejects(
    service.generateQuestionFeedback({
      question: 'How do transactions work?',
      candidateAnswer: 'Transaction isolation controls concurrent transactions.',
      model1Result: { status: 'unavailable', predicted_answer_quality_score: null },
      model2Evaluation: { status: 'unavailable', reason: 'context_provider_not_configured' },
      deterministicAnalysis: {},
      contextSource: 'unavailable',
      reliableReferenceContext: null,
    }),
    (error) => error.reason === 'gemini_timeout',
  )
})

test('feedback with unavailable Model 2 cannot invent missed concepts', async () => {
  const { calls, service } = createService(async () => ({
    output_text: JSON.stringify(validQuestionFeedback),
  }))
  const feedback = await service.generateQuestionFeedback({
    question: 'How do transaction isolation levels affect concurrent reads?',
    candidateAnswer: 'Transaction isolation controls concurrent transactions.',
    model1Result: { status: 'available', predicted_answer_quality_score: 57 },
    model2Evaluation: { status: 'unavailable', reason: 'context_provider_not_configured' },
    deterministicAnalysis: { weaknesses: ['Add technical detail'] },
    analysisIdentity: {
      interviewId: 'interview-1',
      answerId: 'answer-1',
      questionId: 'question-1',
      questionNumber: 1,
    },
    contextSource: 'unavailable',
    contextStatus: 'unavailable',
    reliableReferenceContext: null,
  })

  assert.deepEqual(feedback.missing_concepts, [])
  assert.equal(feedback.feedback_confidence, 'low')
  assert.match(feedback.context_limitation, /could not be verified/)
  assert.equal(feedback.generated_by, 'Google Gemini')
  const prompt = JSON.parse(calls[0].request.input)
  assert.equal(prompt.model2_evaluation.status, 'unavailable')
  assert.equal(prompt.reliable_reference_context, null)
  assert.deepEqual(prompt.analysis_identity, {
    interviewId: 'interview-1',
    answerId: 'answer-1',
    questionId: 'question-1',
    questionNumber: 1,
  })
})

test('missed concepts must come from approved expectations and be absent from the answer', async () => {
  const { service } = createService(async () => ({
    output_text: JSON.stringify({
      ...validQuestionFeedback,
      strengths: [{
        claim: 'The answer covers transactions.',
        evidence: 'Isolation levels control concurrent transactions.',
        why_it_matters: 'This correctly identifies two important terms.',
      }],
      missing_concepts: [
        {
          concept: 'concurrent transactions',
          expected_basis: 'Transaction isolation controls how concurrent transactions see one another.',
          why_it_matters: 'Concurrency is central to this question.',
        },
        {
          concept: 'isolation levels',
          expected_basis: 'Isolation levels balance consistency, concurrency, and anomalies.',
          why_it_matters: 'The levels define the trade-off.',
        },
        {
          concept: 'dirty reads',
          expected_basis: 'anomalies such as dirty reads and non-repeatable reads.',
          why_it_matters: 'This is a concrete anomaly controlled by isolation.',
        },
        {
          concept: 'invented concept',
          expected_basis: 'invented concept appears in a fabricated reference.',
          why_it_matters: 'This should be rejected.',
        },
      ],
    }),
  }))
  const feedback = await service.generateQuestionFeedback({
    question: 'How do transaction isolation levels affect concurrent reads?',
    candidateAnswer: 'Isolation levels control concurrent transactions.',
    analysisIdentity: {
      interviewId: 'interview-1',
      answerId: 'answer-1',
      questionId: 'question-1',
      questionNumber: 1,
    },
    model1Result: { status: 'available', predicted_answer_quality_score: 70 },
    model2Evaluation: { status: 'available', scores: { overall_score: 70 } },
    deterministicAnalysis: {},
    contextSource: 'approved_question_context',
    reliableReferenceContext: {
      ...generatedContext,
      expected_concepts: ['concurrent transactions', 'isolation levels', 'dirty reads'],
    },
  })

  assert.deepEqual(feedback.missing_concepts.map((item) => item.concept), ['dirty reads'])
})

test('generates an overall summary and filters unsupported repeated misses', async () => {
  const { calls, service } = createService(async () => ({
    output_text: JSON.stringify({
      ...validSummary,
      strongest_areas: [
        ...validSummary.strongest_areas,
        { question_id: 'bad-id', observation: 'Unsupported item.', evidence: 'invented quote' },
      ],
      repeatedly_missed_concepts: [
        { concept: 'isolation levels', question_ids: ['q1', 'q2'] },
        { concept: 'invented topic', question_ids: ['q1', 'q2'] },
      ],
    }),
  }))
  const summary = await service.generateOverallSummary({
    interview_role: 'Backend developer',
    questions_and_answers: [
      {
        question_id: 'q1',
        answer: 'Transaction isolation controls concurrent transactions.',
        gemini_feedback_status: 'completed',
        gemini_feedback: {
          reliable_context_used: true,
          missing_concepts: [{ concept: 'isolation levels' }],
        },
      },
      {
        question_id: 'q2',
        answer: 'Transactions run in a database.',
        gemini_feedback_status: 'completed',
        gemini_feedback: {
          reliable_context_used: true,
          missing_concepts: [{ concept: 'isolation levels' }],
        },
      },
    ],
    repeatedly_missed_concepts: [{
      concept: 'isolation levels',
      question_ids: ['q1', 'q2'],
    }],
  })

  assert.deepEqual(summary.repeatedly_missed_concepts, [{
    concept: 'isolation levels',
    question_ids: ['q1', 'q2'],
  }])
  assert.equal(summary.strongest_areas.length, 1)
  assert.equal(summary.generated_by, 'Google Gemini')
  assert.equal(calls[0].request.store, false)
})

test('rejects invalid structured feedback instead of persisting it', async () => {
  const { service } = createService(async () => ({
    output_text: JSON.stringify({ strengths: ['Good job'] }),
  }))

  await assert.rejects(
    service.generateQuestionFeedback({
      question: 'How do transactions work?',
      candidateAnswer: 'Transactions group operations.',
      model1Result: {},
      model2Evaluation: { status: 'unavailable' },
      deterministicAnalysis: {},
      reliableReferenceContext: null,
    }),
    (error) => error.reason === 'gemini_invalid_response',
  )
})

test('generates multiple question feedback entries and summary in one structured request', async () => {
  const { calls, service } = createService(async (request) => {
    const prompt = JSON.parse(request.input)
    return {
      output_text: JSON.stringify({
        question_feedback: prompt.questions.map((item) => ({
          question_id: item.analysis_identity.questionId,
          feedback: {
            ...validQuestionFeedback,
            missing_concepts: [{
              concept: 'isolation levels',
              expected_basis: generatedContext.reference_answer.slice(
                generatedContext.reference_answer.indexOf('Isolation levels'),
              ),
              why_it_matters: 'This explains how isolation levels trade consistency for concurrency.',
            }],
          },
        })),
        overall_summary: validSummary,
      }),
    }
  })
  const input = (questionId, question, candidateAnswer) => ({
    analysisIdentity: { interviewId: 'interview-1', questionId },
    question,
    candidateAnswer,
    model1Result: { status: 'available', predicted_answer_quality_score: 61 },
    model1Scale: { minimum: 0, maximum: 90 },
    model2Evaluation: { status: 'unavailable' },
    model2Scale: { minimum: 0, maximum: 100 },
    deterministicAnalysis: { strengths: ['specific'], weaknesses: [] },
    contextSource: 'approved_question_context',
    reliableReferenceContext: generatedContext,
  })

  const result = await service.generateQuestionFeedbackBatch([
    input('q-a', 'How do isolation levels work?', 'Transaction isolation controls concurrent transactions.'),
    input('q-b', 'What is a dirty read?', 'A dirty read observes an uncommitted value.'),
  ], {
    includeSummary: true,
    summaryContext: { interview_id: 'interview-1', interview_role: 'Backend developer' },
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].request.model, 'test-gemini-model')
  assert.deepEqual(result.questionFeedback.map((item) => item.questionId), ['q-a', 'q-b'])
  assert.deepEqual(result.questionFeedback[0].feedback.missing_concepts.map(
    (item) => item.concept,
  ), ['isolation levels'])
  assert.deepEqual(result.overallSummary, validSummary)
  const prompt = JSON.parse(calls[0].request.input)
  assert.deepEqual(prompt.questions.map((item) => item.analysis_identity.questionId), ['q-a', 'q-b'])
  assert.equal(prompt.questions[0].reliable_reference_context.reference_answer, generatedContext.reference_answer)
})

test('rejects batched responses with missing, duplicated, or mismatched question IDs', async () => {
  const inputs = [{
    analysisIdentity: { questionId: 'expected-question' },
    question: 'What is a transaction?',
    candidateAnswer: 'Transactions group related operations.',
    reliableReferenceContext: null,
  }]
  const invalidResponses = [
    { question_feedback: [] },
    {
      question_feedback: [
        { question_id: 'expected-question', feedback: validQuestionFeedback },
        { question_id: 'expected-question', feedback: validQuestionFeedback },
      ],
    },
    {
      question_feedback: [{
        question_id: 'wrong-question',
        feedback: validQuestionFeedback,
      }],
    },
  ]

  for (const response of invalidResponses) {
    const { service } = createService(async () => ({
      output_text: JSON.stringify(response),
    }))
    await assert.rejects(
      service.generateQuestionFeedbackBatch(inputs),
      (error) => error.reason === 'gemini_invalid_response',
    )
  }
})

test('classifies permanent provider errors without retrying', async () => {
  const cases = [
    [400, 'gemini_invalid_request'],
    [401, 'gemini_authentication_failed'],
    [403, 'gemini_access_denied'],
    [404, 'gemini_model_not_found'],
  ]
  for (const [status, reason] of cases) {
    let calls = 0
    const { service } = createService(async () => {
      calls += 1
      throw Object.assign(new Error('Private provider response'), {
        status,
        error: { status: 'PERMISSION_DENIED' },
      })
    }, { maxRetries: 2 })

    await assert.rejects(
      service.generate({ question: 'How do transactions work?' }),
      (error) => error.reason === reason
        && error.status === status
        && error.model === 'test-gemini-model'
        && !error.message.includes('Private'),
    )
    assert.equal(calls, 1)
  }
})

test('retries network and provider failures with bounded exponential backoff', async () => {
  for (const error of [
    Object.assign(new Error('provider failure'), { status: 503 }),
    Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
  ]) {
    const delays = []
    let calls = 0
    const { service } = createService(async () => {
      calls += 1
      throw error
    }, {
      maxRetries: 2,
      retryDelayMs: 200,
      sleep: async (delay) => delays.push(delay),
    })

    await assert.rejects(
      service.generate({ question: 'How do transactions work?' }),
      (failure) => ['gemini_provider_error', 'gemini_network_error'].includes(failure.reason),
    )
    assert.equal(calls, 3)
    assert.deepEqual(delays, [200, 400])
  }
})
