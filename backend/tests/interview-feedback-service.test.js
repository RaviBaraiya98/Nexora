const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  createInterviewFeedbackService,
} = require('../src/services/interview-feedback-service')
const { createGeminiService } = require('../src/services/gemini-service')
const reportRepository = require('../src/repositories/report-repository')

function clone(value) {
  return structuredClone(value)
}

function createReportRepository(initialReport) {
  let storedReport = clone(initialReport)
  return {
    get storedReport() {
      return storedReport
    },
    claimGeminiFeedback: async (userId, interviewId, { force = false } = {}) => {
      const status = storedReport.analysis.gemini_feedback_status
      if ((!force && status === 'completed') || status === 'processing') return null
      storedReport.analysis.gemini_feedback_status = 'processing'
      storedReport.analysis.gemini_feedback_started_at = new Date()
      return clone(storedReport)
    },
    findReportByInterview: async () => clone(storedReport),
    updateReportAnalysis: async (userId, interviewId, analysis) => {
      storedReport.analysis = clone(analysis)
      return true
    },
  }
}

function answer(questionId, question, text, analysis = null) {
  return {
    answerId: `${questionId}-answer`,
    questionId,
    questionNumber: Number(questionId.replace(/\D/g, '')) || null,
    question,
    answer: text,
    analysis,
    gemini_feedback_status: 'pending',
    gemini_feedback: null,
  }
}

function initialReport(answers) {
  return {
    userId: 'user-feedback-test',
    interviewId: 'interview-feedback-test',
    analysis: {
      interview_context: { role: 'Backend developer' },
      answers,
      gemini_feedback_status: 'pending',
      gemini_overall_summary_status: 'pending',
    },
  }
}

const questionFeedback = {
  overall_assessment: 'The answer provides a starting point but needs a more complete mechanism explanation.',
  strengths: [{
    claim: 'Identifies the transaction boundary.',
    evidence: 'Transaction isolation controls concurrent transactions.',
    why_it_matters: 'That connects the answer to concurrent database behavior.',
  }],
  missing_concepts: [],
  technical_weaknesses: [{
    issue: 'Does not explain concurrency behavior.',
    evidence: 'Transaction isolation controls concurrent transactions.',
    why_it_matters: 'The question asks how concurrent behavior is controlled.',
  }],
  answer_structure: {
    assessment: 'The answer states a point but does not support it with an example.',
    evidence: 'Transaction isolation controls concurrent transactions.',
  },
  clarity: {
    assessment: 'The sentence is understandable but could be more precise.',
    evidence: 'Transaction isolation controls concurrent transactions.',
  },
  improvement_suggestions: ['Explain how concurrent operations interact and give one concrete example.'],
  better_answer_approach: 'Define the transaction boundary, then describe its effect on concurrent operations with an example.',
  example_answer: '',
  key_takeaway: 'Connect the definition to a concrete concurrency effect.',
  feedback_confidence: 'low',
  context_limitation: 'No approved reference context was available.',
  evaluation_limitations: 'Reference correctness could not be verified.',
}

const overallSummary = {
  overall_performance: 'The answers show an initial understanding, with some technical mechanisms needing more detail.',
  strongest_areas: [],
  weakest_areas: [],
  question_specific_problems: [],
  technical_skill_gaps: [],
  answer_quality: {
    structure: 'Use a definition followed by a mechanism and example.',
    clarity: 'Prefer precise technical terms.',
    completeness: 'Explain the relevant mechanisms.',
    relevance: 'Keep each answer focused on its question.',
  },
  repeatedly_missed_concepts: [],
  improvement_roadmap: {
    priority_1: {
      focus: 'Explain mechanisms.',
      actions: ['State how the mechanism works.'],
    },
    priority_2: {
      focus: 'Use examples.',
      actions: ['Connect each explanation to a concrete case.'],
    },
    priority_3: {
      focus: 'Review concepts.',
      actions: ['Revisit technical topics identified in feedback.'],
    },
  },
  final_assessment: 'Your response shows a starting understanding; adding mechanisms and concrete examples would make it more complete.',
  generated_by: 'Google Gemini',
  model: 'test-model',
}

test('feedback runs with unavailable Model 2 and no reliable context, without missed-concept claims', async () => {
  let capturedInput
  const fakeGemini = {
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      capturedInput = input
      return { ...questionFeedback, missed_concepts: [] }
    },
    generateOverallSummary: async () => overallSummary,
  }
  const reports = createReportRepository(initialReport([
    answer('question-1', 'How do transactions isolate concurrent writes?', 'Transactions group database writes.', {
      model1_status: 'available',
      predicted_answer_quality_score: 63,
      model2_evaluation: {
        status: 'unavailable',
        reason: 'gemini_not_configured',
      },
    }),
  ]))
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports,
    getContext: async () => ({
      available: false,
      reason: 'context_provider_not_configured',
    }),
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')

  assert.equal(capturedInput.model2Evaluation.status, 'unavailable')
  assert.equal(capturedInput.reliableReferenceContext, null)
  assert.equal(
    reports.storedReport.analysis.answers[0].gemini_feedback_status,
    'completed',
  )
  assert.deepEqual(
    reports.storedReport.analysis.answers[0].gemini_feedback?.missing_concepts,
    [],
    JSON.stringify(reports.storedReport.analysis.answers[0]),
  )
  assert.equal(reports.storedReport.analysis.gemini_feedback_status, 'completed')
})

test('default feedback service resolves the exported Gemini instance', async () => {
  const geminiPath = require.resolve('../src/services/gemini-service')
  const feedbackPath = require.resolve('../src/services/interview-feedback-service')
  const previousGemini = require.cache[geminiPath]
  const previousFeedback = require.cache[feedbackPath]
  let capturedInput
  const fakeGemini = {
    model: 'test-model',
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      capturedInput = input
      return questionFeedback
    },
    generateOverallSummary: async () => overallSummary,
  }
  require.cache[geminiPath] = {
    id: geminiPath,
    filename: geminiPath,
    loaded: true,
    exports: { geminiService: fakeGemini },
  }
  delete require.cache[feedbackPath]

  try {
    const { createInterviewFeedbackService: createServiceWithDefaultGemini } = require(
      '../src/services/interview-feedback-service',
    )
    const reports = createReportRepository(initialReport([
      answer('question-1', 'What is a transaction?', 'Transactions group related operations.'),
    ]))
    const service = createServiceWithDefaultGemini({
      reports,
      getContext: async () => ({ available: false }),
      logger: { warn() {} },
    })

    await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')

    assert.equal(reports.storedReport.analysis.answers[0].gemini_feedback_status, 'completed')
    assert.equal(capturedInput.analysisIdentity.answerId, 'question-1-answer')
  } finally {
    if (previousGemini) require.cache[geminiPath] = previousGemini
    else delete require.cache[geminiPath]
    if (previousFeedback) require.cache[feedbackPath] = previousFeedback
    else delete require.cache[feedbackPath]
  }
})

test('four distinct questions keep their own answers, evaluations, context, and feedback', async () => {
  const questions = [
    {
      questionId: 'q-polymorphism',
      questionNumber: 1,
      question: 'Explain polymorphism.',
      answer: 'Polymorphism lets one interface represent many forms; a Shape reference can call draw on Circle.',
      score: 82,
      context: {
        domain: 'Software Engineering',
        topic: 'Object-oriented programming',
        question_intent: 'Assess runtime polymorphism',
        reference_answer: 'Polymorphism allows one interface to support different implementations, often through dynamic dispatch.',
        expected_concepts: ['one interface', 'different implementations', 'dynamic dispatch'],
      },
    },
    {
      questionId: 'q-memory',
      questionNumber: 2,
      question: 'Explain stack and heap memory.',
      answer: 'Stack and heap are exactly the same memory area.',
      score: 24,
      context: {
        domain: 'Computer Systems',
        topic: 'Memory management',
        question_intent: 'Compare stack and heap allocation',
        reference_answer: 'The stack stores call frames with scoped lifetimes, while the heap supports dynamic allocation and explicit or managed lifetime.',
        expected_concepts: ['stack frames', 'heap allocation', 'lifetime'],
      },
    },
    {
      questionId: 'q-linked-list',
      questionNumber: 3,
      question: 'What is a linked list?',
      answer: 'A linked list is nodes connected by pointers; adding at the head takes O(1).',
      score: 68,
      context: {
        domain: 'Data Structures',
        topic: 'Linked lists',
        question_intent: 'Assess linked-list structure and operations',
        reference_answer: 'A linked list stores nodes connected by links. Head insertion is constant time, while access by position requires sequential traversal.',
        expected_concepts: ['nodes connected by links', 'head insertion', 'sequential access'],
      },
    },
    {
      questionId: 'q-git',
      questionNumber: 4,
      question: 'Explain Git.',
      answer: 'Git is a weather report.',
      score: 5,
      context: {
        domain: 'Software Engineering',
        topic: 'Version control',
        question_intent: 'Assess understanding of distributed version control',
        reference_answer: 'Git tracks source history through commits and branches and supports distributed collaboration.',
        expected_concepts: ['version control', 'commits', 'branches'],
      },
    },
  ]
  const reportAnswers = questions.map((item) => ({
    ...answer(
      item.questionId,
      item.question,
      item.answer,
      {
          model1_status: 'available',
          predicted_answer_quality_score: item.score,
          model2_evaluation: {
            status: 'available',
            scores: { overall_score: item.score + 3, technical_correctness: item.score + 1 },
            context_source: 'approved_question_context',
            context_status: 'approved',
          },
      },
    ),
    questionNumber: item.questionNumber,
  }))
  const reports = createReportRepository(initialReport(reportAnswers))
  const inputs = []
  let summaryInputValue
  const fakeGemini = {
    model: 'test-model',
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      inputs.push(input)
      const source = questions.find((item) => item.questionId === input.analysisIdentity.questionId)
      const evidence = source.answer
      const blankFeedback = {
        ...questionFeedback,
        overall_assessment: `Specific assessment for ${source.question}.`,
        strengths: [],
        missing_concepts: [],
        technical_weaknesses: [],
        answer_structure: { assessment: 'Answer structure assessed.', evidence },
        clarity: { assessment: 'Written clarity assessed.', evidence },
        improvement_suggestions: [`Address ${source.question}`],
      }
      if (source.questionId === 'q-polymorphism') {
        blankFeedback.strengths = [{
          claim: 'Connects a shared interface to different forms.',
          evidence: 'Polymorphism lets one interface represent many forms',
          why_it_matters: 'That directly explains the central idea.',
        }]
      } else if (source.questionId === 'q-memory') {
        blankFeedback.technical_weaknesses = [{
          issue: 'Incorrectly says stack and heap are the same.',
          evidence: 'Stack and heap are exactly the same memory area.',
          why_it_matters: 'They have different allocation and lifetime behavior.',
        }]
      } else if (source.questionId === 'q-linked-list') {
        blankFeedback.strengths = [{
          claim: 'Describes node links and head insertion.',
          evidence: 'A linked list is nodes connected by pointers; adding at the head takes O(1).',
          why_it_matters: 'This correctly gives the structure and one operation cost.',
        }]
        blankFeedback.missing_concepts = [{
          concept: 'sequential access',
          expected_basis: 'access by position requires sequential traversal.',
          why_it_matters: 'This is a key trade-off compared with indexed arrays.',
        }]
      } else {
        blankFeedback.overall_assessment = 'The response is irrelevant to the version-control question.'
        blankFeedback.strengths = []
        blankFeedback.technical_weaknesses = [{
          issue: 'The response describes weather rather than version control.',
          evidence: 'Git is a weather report.',
          why_it_matters: 'It does not address the asked software-engineering concept.',
        }]
      }
      return blankFeedback
    },
    generateOverallSummary: async (input) => {
      summaryInputValue = input
      return overallSummary
    },
  }
  const contextCalls = []
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports,
    getContext: async (questionId, questionText) => {
      contextCalls.push({ questionId, questionText })
      const source = questions.find((item) => item.questionId === questionId)
      assert.equal(source.question, questionText)
      return {
        available: true,
        context: source.context,
        contextSource: 'approved_question_context',
        contextStatus: 'approved',
      }
    },
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')

  assert.deepEqual(inputs.map((item) => item.analysisIdentity.questionId), questions.map((item) => item.questionId))
  assert.deepEqual(inputs.map((item) => item.analysisIdentity.answerId), reportAnswers.map((item) => item.answerId))
  assert.deepEqual(inputs.map((item) => item.analysisIdentity.interviewId), Array(4).fill('interview-feedback-test'))
  assert.deepEqual(inputs.map((item) => item.analysisIdentity.questionNumber), [1, 2, 3, 4])
  assert.deepEqual(inputs.map((item) => item.candidateAnswer), questions.map((item) => item.answer))
  assert.deepEqual(inputs.map((item) => item.reliableReferenceContext.topic), questions.map((item) => item.context.topic))
  assert.deepEqual(inputs.map((item) => item.model2Evaluation.scores.overall_score), questions.map((item) => item.score + 3))
  assert.deepEqual(contextCalls.map((item) => item.questionId), questions.map((item) => item.questionId))

  const savedAnswers = reports.storedReport.analysis.answers
  assert.deepEqual(savedAnswers.map((item) => item.answerId), reportAnswers.map((item) => item.answerId))
  assert.match(savedAnswers[0].gemini_feedback.strengths[0].claim, /shared interface/)
  assert.match(savedAnswers[1].gemini_feedback.technical_weaknesses[0].issue, /same/)
  assert.deepEqual(savedAnswers[2].gemini_feedback.missing_concepts.map((item) => item.concept), ['sequential access'])
  assert.equal(savedAnswers[3].gemini_feedback.strengths.length, 0)
  assert.match(savedAnswers[3].gemini_feedback.overall_assessment, /irrelevant/)
  assert.equal(summaryInputValue.questions_and_answers[0].answer, questions[0].answer)
  assert.equal(summaryInputValue.questions_and_answers[3].answer, questions[3].answer)
  assert.deepEqual(
    summaryInputValue.questions_and_answers.map((item) => item.question_id),
    questions.map((item) => item.questionId),
  )
  assert.ok(summaryInputValue.questions_and_answers.every(
    (item) => item.gemini_feedback_status === 'completed',
  ))
  assert.match(
    summaryInputValue.questions_and_answers[1].gemini_feedback.technical_weaknesses[0].issue,
    /same/,
  )
  assert.deepEqual(
    savedAnswers.map((item) => item.analysis.model2_evaluation.scores.overall_score),
    questions.map((item) => item.score + 3),
  )
})

test('overall summary receives concepts repeatedly missed across approved contexts', async () => {
  const reportAnswers = [
    answer('q1', 'What is atomicity?', 'It keeps an operation together.', {
      model2_evaluation: { status: 'available', context_source: 'approved_question_context' },
    }),
    answer('q2', 'Why is atomicity useful?', 'It prevents partial operations.', {
      model2_evaluation: { status: 'available', context_source: 'approved_question_context' },
    }),
  ]
  const reports = createReportRepository(initialReport(reportAnswers))
  let summaryInputValue
  const service = createInterviewFeedbackService({
    gemini: {
      model: 'test-model',
      isConfigured: () => true,
      generateQuestionFeedback: async () => ({
        ...questionFeedback,
        missing_concepts: [{
          concept: 'atomicity',
          expected_basis: 'Atomicity ensures a transaction is all-or-nothing.',
          why_it_matters: 'This is the defining property of atomicity.',
        }],
      }),
      generateOverallSummary: async (input) => {
        summaryInputValue = input
        return overallSummary
      },
    },
    reports,
    getContext: async () => ({
      available: true,
      contextSource: 'approved_question_context',
      contextStatus: 'approved',
      context: {
        domain: 'Databases',
        topic: 'Transactions',
        question_intent: 'Assess transaction properties',
        reference_answer: 'Atomicity ensures a transaction is all-or-nothing.',
        expected_concepts: ['atomicity'],
      },
    }),
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')

  assert.deepEqual(summaryInputValue.repeatedly_missed_concepts, [{
    concept: 'atomicity',
    question_ids: ['q1', 'q2'],
  }])
})

test('answer fingerprints prevent reuse after content changes and allow explicit history regeneration', async () => {
  let questionCalls = 0
  let summaryCalls = 0
  const reports = createReportRepository(initialReport([
    answer('question-1', 'What is a transaction?', 'A transaction groups operations.'),
  ]))
  const gemini = {
    model: 'test-model',
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      questionCalls += 1
      return {
        ...questionFeedback,
        overall_assessment: `Feedback ${questionCalls} for: ${input.candidateAnswer}`,
      }
    },
    generateOverallSummary: async () => {
      summaryCalls += 1
      return overallSummary
    },
  }
  const service = createInterviewFeedbackService({
    gemini,
    reports,
    getContext: async () => ({ available: false, reason: 'no_approved_context' }),
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')
  const originalFingerprint = reports.storedReport.analysis.answers[0].gemini_feedback_fingerprint
  assert.ok(originalFingerprint)
  assert.equal(questionCalls, 1)

  reports.storedReport.analysis.gemini_feedback_status = 'pending'
  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')
  assert.equal(questionCalls, 1)
  assert.equal(summaryCalls, 1)

  reports.storedReport.analysis.answers[0].answer = 'A transaction is a sequence of database operations.'
  reports.storedReport.analysis.gemini_feedback_status = 'pending'
  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')
  assert.equal(questionCalls, 2)
  assert.notEqual(
    reports.storedReport.analysis.answers[0].gemini_feedback_fingerprint,
    originalFingerprint,
  )

  await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
    { force: true },
  )
  assert.equal(questionCalls, 3)
  assert.equal(summaryCalls, 3)
})

test('partial failures do not block other answers or summary and retry skips completed feedback', async () => {
  const counts = new Map()
  let summaryCalls = 0
  let allowFirstAnswer = false
  const fakeGemini = {
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      const key = input.question
      counts.set(key, (counts.get(key) || 0) + 1)
      if (key === 'Question one' && !allowFirstAnswer) {
        throw Object.assign(new Error('private upstream details'), {
          reason: 'gemini_invalid_response',
        })
      }
      return { ...questionFeedback }
    },
    generateOverallSummary: async () => {
      summaryCalls += 1
      return overallSummary
    },
  }
  const reports = createReportRepository(initialReport([
    answer('question-1', 'Question one', 'First answer'),
    answer('question-2', 'Question two', 'Second answer'),
  ]))
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports,
    getContext: async () => ({ available: false, reason: 'context_missing' }),
    logger: { warn() {} },
  })

  const firstResult = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )
  assert.equal(firstResult.status, 'partial')
  assert.equal(reports.storedReport.analysis.answers[0].gemini_feedback_status, 'unavailable')
  assert.equal(reports.storedReport.analysis.answers[0].gemini_feedback_reason, 'gemini_invalid_response')
  assert.equal(reports.storedReport.analysis.answers[1].gemini_feedback_status, 'completed')
  assert.equal(reports.storedReport.analysis.gemini_overall_summary_status, 'completed')

  allowFirstAnswer = true
  const secondResult = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )

  assert.equal(secondResult.status, 'completed')
  assert.equal(counts.get('Question one'), 2)
  assert.equal(counts.get('Question two'), 1)
  assert.equal(summaryCalls, 2)
  assert.equal(
    reports.storedReport.analysis.answers[0].gemini_feedback_status,
    'completed',
  )
})

test('a rate limit pauses remaining Gemini requests and retries unfinished items later', async () => {
  const calls = []
  let rateLimited = true
  let summaryCalls = 0
  const fakeGemini = {
    model: 'test-model',
    isConfigured: () => true,
    generateQuestionFeedback: async (input) => {
      calls.push(input.question)
      if (input.question === 'Question one' && rateLimited) {
        throw Object.assign(new Error('rate limited'), {
          reason: 'gemini_rate_limited',
        })
      }
      return { ...questionFeedback }
    },
    generateOverallSummary: async () => {
      summaryCalls += 1
      return overallSummary
    },
  }
  const reports = createReportRepository(initialReport([
    answer('question-1', 'Question one', 'First answer'),
    answer('question-2', 'Question two', 'Second answer'),
    answer('question-3', 'Question three', 'Third answer'),
  ]))
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports,
    getContext: async () => ({ available: false, reason: 'context_missing' }),
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')

  assert.deepEqual(calls, ['Question one'])
  assert.equal(summaryCalls, 0)
  assert.ok(reports.storedReport.analysis.answers.every(
    (item) => item.gemini_feedback_reason === 'gemini_rate_limited',
  ))
  assert.equal(
    reports.storedReport.analysis.gemini_overall_summary_reason,
    'gemini_rate_limited',
  )

  rateLimited = false
  const result = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )

  assert.equal(result.status, 'completed')
  assert.deepEqual(calls, ['Question one', 'Question one', 'Question two', 'Question three'])
  assert.equal(summaryCalls, 1)
})

test('completed reports are not regenerated and persisted feedback can be reopened', async () => {
  const saved = await reportRepository.createReport({
    userId: 'user-report-reopen-test',
    interviewId: 'interview-report-reopen-test',
    analysis: {
      answers: [answer('question-1', 'Question', 'Answer')],
      gemini_feedback_status: 'pending',
      gemini_overall_summary_status: 'pending',
    },
  })
  const fakeGemini = {
    isConfigured: () => true,
    generateQuestionFeedback: async () => questionFeedback,
    generateOverallSummary: async () => overallSummary,
  }
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports: reportRepository,
    getContext: async () => ({ available: false }),
    logger: { warn() {} },
  })

  const result = await service.processInterviewFeedback(
    'user-report-reopen-test',
    'interview-report-reopen-test',
  )
  const reopened = await reportRepository.findReportByInterview(
    'user-report-reopen-test',
    'interview-report-reopen-test',
  )
  const duplicate = await service.processInterviewFeedback(
    'user-report-reopen-test',
    'interview-report-reopen-test',
  )

  assert.equal(result.status, 'completed')
  assert.equal(reopened.analysis.gemini_feedback_status, 'completed')
  assert.equal(reopened.analysis.gemini_overall_summary.final_assessment, overallSummary.final_assessment)
  assert.equal(duplicate.status, 'not_claimed')
  assert.ok(saved._id)
})

test('completed historical reports can be claimed once for explicit regeneration', async () => {
  const userId = 'user-feedback-regenerate-test'
  const interviewId = 'interview-feedback-regenerate-test'
  await reportRepository.createReport({
    userId,
    interviewId,
    analysis: {
      answers: [answer('question-1', 'What is a transaction?', 'A transaction groups operations.')],
      gemini_feedback_status: 'completed',
    },
  })

  const claimed = await reportRepository.claimGeminiFeedback(
    userId,
    interviewId,
    { force: true },
  )
  const duplicate = await reportRepository.claimGeminiFeedback(
    userId,
    interviewId,
    { force: true },
  )

  assert.equal(claimed.analysis.gemini_feedback_status, 'processing')
  assert.equal(duplicate, null)
})

test('Gemini-disabled reports finish as unavailable without delaying the job', async () => {
  const fakeGemini = {
    isConfigured: () => false,
    generateQuestionFeedback: async () => {
      throw new Error('Must not be called')
    },
    generateOverallSummary: async () => {
      throw new Error('Must not be called')
    },
  }
  const reports = createReportRepository(initialReport([
    answer('question-1', 'Question', 'Answer'),
  ]))
  const scheduled = []
  const service = createInterviewFeedbackService({
    gemini: fakeGemini,
    reports,
    getContext: async () => ({ available: false }),
    scheduler: (callback) => scheduled.push(callback),
    logger: { warn() {} },
  })

  assert.deepEqual(
    service.queueInterviewFeedback('user-feedback-test', 'interview-feedback-test'),
    { status: 'pending' },
  )
  assert.equal(scheduled.length, 1)
  await scheduled[0]()
  assert.equal(reports.storedReport.analysis.answers[0].gemini_feedback_reason, 'gemini_not_configured')
  assert.equal(reports.storedReport.analysis.gemini_overall_summary_status, 'unavailable')
})

test('the official Gemini feedback implementation filters unsupported missed concepts', async () => {
  const summaryOutput = { ...overallSummary }
  delete summaryOutput.generated_by
  delete summaryOutput.model
  const gemini = createGeminiService({
    apiKey: 'test-only-not-a-real-key',
    model: 'test-model',
    client: {
      interactions: {
        create: async () => ({
          output_text: JSON.stringify({
            question_feedback: [{
              question_id: 'question-1',
              feedback: {
                ...questionFeedback,
                missing_concepts: [{
                  concept: 'invented topic',
                  expected_basis: 'invented topic',
                  why_it_matters: 'This is not approved expected context.',
                }],
              },
            }],
            overall_summary: summaryOutput,
          }),
        }),
      },
    },
  })
  const reports = createReportRepository(initialReport([
    answer('question-1', 'Question', 'Answer', {
      model2_evaluation: { status: 'unavailable' },
    }),
  ]))
  const service = createInterviewFeedbackService({
    gemini,
    reports,
    getContext: async () => ({
      available: true,
      contextSource: 'gemini_generated',
      contextStatus: 'generated_unreviewed',
      context: {
        domain: 'Database Systems',
        topic: 'Transactions',
        question_intent: 'Explain transaction behavior',
        reference_answer: 'Transactions group database operations.',
        expected_concepts: 'atomicity | consistency',
      },
    }),
    logger: { warn() {} },
  })

  await service.processInterviewFeedback('user-feedback-test', 'interview-feedback-test')
  assert.equal(
    reports.storedReport.analysis.answers[0].gemini_feedback_status,
    'completed',
    JSON.stringify(reports.storedReport.analysis.answers[0]),
  )
  assert.deepEqual(
    reports.storedReport.analysis.answers[0].gemini_feedback.missing_concepts,
    [],
  )
  assert.equal(
    reports.storedReport.analysis.answers[0].gemini_feedback.reliable_context_used,
    false,
  )
})

test('small interviews use one Gemini batch request for question feedback and summary', async () => {
  const answers = [
    answer('small-q1', 'What is a transaction?', 'A transaction groups database operations.', {
      model1_status: 'available',
      predicted_answer_quality_score: 72,
      model2_evaluation: { status: 'unavailable', reason: 'context_missing' },
    }),
    answer('small-q2', 'What is normalization?', 'Normalization reduces duplicated data.', {
      model1_status: 'available',
      predicted_answer_quality_score: 68,
      model2_evaluation: { status: 'unavailable', reason: 'context_missing' },
    }),
  ]
  const reports = createReportRepository(initialReport(answers))
  const batchCalls = []
  let separateSummaryCalls = 0
  const service = createInterviewFeedbackService({
    gemini: {
      model: 'test-model',
      isConfigured: () => true,
      generateQuestionFeedbackBatch: async (inputs, options) => {
        batchCalls.push({ ids: inputs.map((input) => input.analysisIdentity.questionId), options })
        return {
          questionFeedback: inputs.map((input) => ({
            questionId: input.analysisIdentity.questionId,
            feedback: questionFeedback,
          })),
          overallSummary,
        }
      },
      validateOverallSummary: () => overallSummary,
      generateOverallSummary: async () => {
        separateSummaryCalls += 1
        return overallSummary
      },
    },
    reports,
    getContext: async () => ({ available: false, reason: 'context_missing' }),
    logger: { warn() {} },
  })

  const result = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )

  assert.equal(result.status, 'completed')
  assert.equal(batchCalls.length, 1)
  assert.deepEqual(batchCalls[0].ids, ['small-q1', 'small-q2'])
  assert.equal(batchCalls[0].options.includeSummary, true)
  assert.equal(separateSummaryCalls, 0)
  assert.deepEqual(
    reports.storedReport.analysis.answers.map((item) => item.analysis.predicted_answer_quality_score),
    [72, 68],
  )
})

test('a standard 10-question interview uses one Gemini request when its payload fits', async () => {
  const answers = Array.from({ length: 10 }, (_, index) => answer(
    `standard-q${index + 1}`,
    `Question ${index + 1}`,
    `Candidate answer ${index + 1}.`,
  ))
  const reports = createReportRepository(initialReport(answers))
  const batchCalls = []
  let separateSummaryCalls = 0
  const service = createInterviewFeedbackService({
    gemini: {
      model: 'test-model',
      isConfigured: () => true,
      generateQuestionFeedbackBatch: async (inputs, options) => {
        batchCalls.push({
          ids: inputs.map((input) => input.analysisIdentity.questionId),
          includeSummary: options.includeSummary,
        })
        return {
          questionFeedback: inputs.map((input) => ({
            questionId: input.analysisIdentity.questionId,
            feedback: questionFeedback,
          })),
          overallSummary,
        }
      },
      validateOverallSummary: () => overallSummary,
      generateOverallSummary: async () => {
        separateSummaryCalls += 1
        return overallSummary
      },
    },
    reports,
    getContext: async () => ({ available: false, reason: 'context_missing' }),
    logger: { warn() {} },
  })

  const result = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )

  assert.equal(result.status, 'completed')
  assert.equal(batchCalls.length, 1)
  assert.equal(batchCalls[0].ids.length, 10)
  assert.equal(batchCalls[0].includeSummary, true)
  assert.equal(separateSummaryCalls, 0)
})

test('large interviews batch questions and retry only the failed batch', async () => {
  const answers = Array.from({ length: 11 }, (_, index) => answer(
    `large-q${index + 1}`,
    `Question ${index + 1}`,
    `Candidate answer ${index + 1}.`,
    {
      model1_status: 'available',
      predicted_answer_quality_score: 40 + index,
      model2_evaluation: { status: 'unavailable' },
    },
  ))
  const reports = createReportRepository(initialReport(answers))
  const batchCalls = []
  let failSecondBatch = true
  let separateSummaryCalls = 0
  const service = createInterviewFeedbackService({
    gemini: {
      model: 'test-model',
      isConfigured: () => true,
      generateQuestionFeedbackBatch: async (inputs, options) => {
        const ids = inputs.map((input) => input.analysisIdentity.questionId)
        batchCalls.push({
          ids,
          includeSummary: options.includeSummary,
          summaryQuestionIds: options.summaryContext.questions_and_answers?.map(
            (item) => item.question_id,
          ) || [],
        })
        if (failSecondBatch && ids.includes('large-q5')) {
          throw Object.assign(new Error('Invalid structured response'), {
            reason: 'gemini_invalid_response',
          })
        }
        return {
          questionFeedback: inputs.map((input) => ({
            questionId: input.analysisIdentity.questionId,
            feedback: questionFeedback,
          })),
          overallSummary: options.includeSummary ? overallSummary : null,
        }
      },
      validateOverallSummary: () => overallSummary,
      generateOverallSummary: async () => {
        separateSummaryCalls += 1
        return overallSummary
      },
    },
    reports,
    getContext: async () => ({ available: false, reason: 'context_missing' }),
    logger: { warn() {} },
  })

  const firstResult = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )
  assert.equal(firstResult.status, 'partial')
  assert.deepEqual(batchCalls.slice(0, 3).map((call) => call.ids.length), [4, 4, 3])
  assert.ok(batchCalls.slice(0, 3).every((call) => !call.includeSummary))
  assert.equal(separateSummaryCalls, 1)
  assert.equal(reports.storedReport.analysis.answers[0].gemini_feedback_status, 'completed')
  assert.equal(reports.storedReport.analysis.answers[4].gemini_feedback_status, 'unavailable')
  assert.equal(reports.storedReport.analysis.answers[10].gemini_feedback_status, 'completed')

  failSecondBatch = false
  const retryResult = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )
  assert.equal(retryResult.status, 'completed')
  assert.equal(batchCalls.length, 4)
  assert.deepEqual(batchCalls[3].ids, ['large-q5', 'large-q6', 'large-q7', 'large-q8'])
  assert.equal(batchCalls[3].includeSummary, true)
  assert.equal(batchCalls[3].summaryQuestionIds.length, 11)
  assert.equal(separateSummaryCalls, 1)
  assert.deepEqual(
    reports.storedReport.analysis.answers.map((item) => item.analysis.predicted_answer_quality_score),
    answers.map((item) => item.analysis.predicted_answer_quality_score),
  )
})

test('an unexpected worker exception persists a terminal failed status', async () => {
  const reports = createReportRepository(initialReport([
    answer('question-1', 'What is a transaction?', 'A transaction groups operations.'),
  ]))
  const update = reports.updateReportAnalysis
  let failFirstUpdate = true
  reports.updateReportAnalysis = async (...args) => {
    if (failFirstUpdate) {
      failFirstUpdate = false
      throw new Error('Temporary persistence failure')
    }
    return update(...args)
  }
  const service = createInterviewFeedbackService({
    gemini: {
      model: 'test-model',
      isConfigured: () => true,
      generateQuestionFeedback: async () => questionFeedback,
      generateOverallSummary: async () => overallSummary,
    },
    reports,
    getContext: async () => ({ available: false }),
    logger: { warn() {}, error() {} },
  })

  const result = await service.processInterviewFeedback(
    'user-feedback-test',
    'interview-feedback-test',
  )

  assert.equal(result.status, 'failed')
  assert.equal(reports.storedReport.analysis.gemini_feedback_status, 'failed')
  assert.notEqual(reports.storedReport.analysis.gemini_feedback_status, 'processing')
})
