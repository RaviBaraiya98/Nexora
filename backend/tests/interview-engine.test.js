const assert = require('node:assert/strict')
const { test } = require('node:test')

function installModuleStub(modulePath, exports) {
  const resolvedPath = require.resolve(modulePath)
  const previous = require.cache[resolvedPath]
  require.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports,
  }
  return () => {
    if (previous) require.cache[resolvedPath] = previous
    else delete require.cache[resolvedPath]
  }
}

test('answer submission persists and completes if AI analysis fails', async () => {
  const restores = []
  const enginePath = require.resolve('../src/services/interview-engine')
  const previousEngine = require.cache[enginePath]
  const originalWarn = console.warn
  console.warn = () => {}

  const interview = {
    _id: 'interview-1',
    studentId: 'student-1',
    status: 'in_progress',
    startedAt: new Date(Date.now() - 10_000),
    companySnapshot: { name: 'Nexora' },
    roleSnapshot: { name: 'Developer' },
    save: async () => {},
    lean: async () => ({
      _id: 'interview-1',
      studentId: 'student-1',
      status: interview.status,
      startedAt: interview.startedAt,
      companySnapshot: interview.companySnapshot,
      roleSnapshot: interview.roleSnapshot,
      currentQuestionIndex: interview.currentQuestionIndex,
      analysisStatus: interview.analysisStatus,
      answeredQuestions: interview.answeredQuestions,
      totalQuestions: interview.totalQuestions,
    }),
  }
  const interviewQuestion = {
    _id: 'interview-question-1',
    interviewId: 'interview-1',
    questionId: 'question-record-1',
    order: 0,
    startedAt: new Date(Date.now() - 5_000),
    questionSnapshot: { text: 'What is normalization?' },
    status: 'active',
    save: async () => {},
  }
  let savedAnswer
  let createdReport
  let analysisRequest
  let feedbackQueueCount = 0

  try {
    restores.push(installModuleStub('mongoose', {
      connection: { readyState: 1 },
    }))
    restores.push(installModuleStub('../src/models/company', {}))
    restores.push(installModuleStub('../src/models/role', {}))
    restores.push(installModuleStub('../src/models/question', {
      db: { readyState: 1 },
      findById: () => ({
        lean: async () => ({
          topicId: 'Databases',
          referenceAnswer: 'Normalization reduces redundancy.',
          expectedConcepts: ['redundancy', 'integrity'],
          source: {
            domain: 'Software Engineering',
            question_intent: 'definition',
          },
        }),
      }),
    }))
    restores.push(installModuleStub('../src/models/interview', {
      findOne: () => interview,
    }))
    restores.push(installModuleStub('../src/models/interview-blueprint', {}))
    restores.push(installModuleStub('../src/models/interview-question', {
      findOne: async () => interviewQuestion,
      countDocuments: async () => 1,
      find: () => ({
        sort: () => ({ lean: async () => [interviewQuestion] }),
      }),
    }))
    restores.push(installModuleStub('../src/models/answer', {
      findOneAndUpdate: async (filter, update) => {
        assert.deepEqual(filter, {
          interviewQuestionId: 'interview-question-1',
          studentId: 'student-1',
        })
        savedAnswer = {
          ...update,
          interviewQuestionId: filter.interviewQuestionId,
          _id: 'answer-1',
          save: async () => {},
        }
        return savedAnswer
      },
      countDocuments: async () => 1,
      find: () => ({ lean: async () => [savedAnswer] }),
    }))
    restores.push(installModuleStub('../src/services/ai-analysis-service', {
      analyzeAnswer: async (request) => {
        analysisRequest = request
        throw new Error('AI service unavailable')
      },
    }))
    restores.push(installModuleStub('../src/services/question-context-service', {
      prepareQuestionContext: async () => {
        throw new Error('Context store failure stays server-side')
      },
    }))
    restores.push(installModuleStub('../src/repositories/report-repository', {
      createReport: async (report) => {
        createdReport = report
      },
      findReportByInterview: async () => null,
      listReports: async () => [],
    }))
    restores.push(installModuleStub('../src/services/interview-feedback-service', {
      interviewFeedbackService: {
        queueInterviewFeedback: () => {
          feedbackQueueCount += 1
          return { status: 'pending' }
        },
      },
    }))
    delete require.cache[enginePath]
    const { submitAnswer } = require('../src/services/interview-engine')

    const session = await submitAnswer(
      'interview-1',
      'interview-question-1',
      'student-1',
      {
        question_id: 'question-record-1',
        answer: { text: 'It reduces redundancy.' },
      },
    )

    assert.equal(savedAnswer.status, 'submitted')
    assert.equal(savedAnswer.questionId, 'question-record-1')
    assert.equal(savedAnswer.questionSnapshot.questionId, 'question-record-1')
    assert.equal(savedAnswer.answer.text, 'It reduces redundancy.')
    assert.equal(interviewQuestion.status, 'answered')
    assert.equal(interview.status, 'completed')
    assert.equal(interview.analysisStatus, 'failed')
    assert.equal(session.interview.status, 'completed')
    assert.equal(analysisRequest.questionContext, null)
    assert.equal(analysisRequest.questionId, 'question-record-1')
    assert.equal(analysisRequest.questionContextReason, 'context_lookup_failed')
    assert.equal(feedbackQueueCount, 1)
    assert.equal(createdReport.analysis.answers[0].answerId, 'answer-1')
    assert.equal(createdReport.analysis.answers[0].interviewQuestionId, 'interview-question-1')
    assert.equal(createdReport.analysis.answers[0].questionId, 'question-record-1')
    assert.equal(createdReport.analysis.answers[0].questionNumber, 1)
  } finally {
    delete require.cache[enginePath]
    if (previousEngine) require.cache[enginePath] = previousEngine
    for (const restore of restores.reverse()) restore()
    console.warn = originalWarn
  }
})

test('dataset-backed answers use snapshotted Model 2 context without context generation', async () => {
  const restores = []
  const enginePath = require.resolve('../src/services/interview-engine')
  const previousEngine = require.cache[enginePath]
  const originalWarn = console.warn
  console.warn = () => {}

  const context = {
    domain: 'Programming Fundamentals',
    topic: 'OOP',
    questionIntent: 'definition',
    referenceAnswer: 'Object-oriented programming organizes software around objects.',
    expectedConcepts: ['encapsulation', 'inheritance', 'polymorphism'],
  }
  const scores = {
    technical_correctness: 71,
    concept_coverage: 72,
    completeness: 73,
    question_relevance: 74,
    answer_structure: 75,
    clarity: 76,
    overall_score: 74,
  }
  const interview = {
    _id: 'interview-dataset-answer',
    studentId: 'student-dataset-answer',
    status: 'in_progress',
    startedAt: new Date(Date.now() - 10_000),
    companySnapshot: { name: 'Nexora' },
    roleSnapshot: { name: 'Software Engineer' },
    save: async () => {},
    lean: async () => ({
      _id: 'interview-dataset-answer',
      studentId: 'student-dataset-answer',
      status: interview.status,
      startedAt: interview.startedAt,
      companySnapshot: interview.companySnapshot,
      roleSnapshot: interview.roleSnapshot,
      currentQuestionIndex: interview.currentQuestionIndex,
      analysisStatus: interview.analysisStatus,
      answeredQuestions: interview.answeredQuestions,
      totalQuestions: interview.totalQuestions,
    }),
  }
  const interviewQuestion = {
    _id: 'interview-question-dataset',
    interviewId: 'interview-dataset-answer',
    questionId: 'knowledge:NQ001_1',
    order: 0,
    startedAt: new Date(Date.now() - 5_000),
    questionSnapshot: {
      questionId: 'knowledge:NQ001_1',
      knowledgeDatasetId: 'NQ001_1',
      text: 'Define OOP. What are its key characteristics?',
    },
    evaluationContext: context,
    status: 'active',
    save: async () => {},
  }
  let savedAnswer
  let createdReport
  let analysisRequest
  let contextGenerationCalls = 0

  try {
    restores.push(installModuleStub('mongoose', {
      connection: { readyState: 1 },
    }))
    restores.push(installModuleStub('../src/models/company', {}))
    restores.push(installModuleStub('../src/models/role', {}))
    restores.push(installModuleStub('../src/models/question', {}))
    restores.push(installModuleStub('../src/models/interview', {
      findOne: () => interview,
    }))
    restores.push(installModuleStub('../src/models/interview-blueprint', {}))
    restores.push(installModuleStub('../src/models/interview-question', {
      findOne: () => ({
        select: async (projection) => {
          assert.equal(projection, '+evaluationContext')
          return interviewQuestion
        },
      }),
      countDocuments: async () => 1,
      find: () => ({
        sort: () => ({ lean: async () => [interviewQuestion] }),
      }),
    }))
    restores.push(installModuleStub('../src/models/answer', {
      findOneAndUpdate: async (_filter, update) => {
        savedAnswer = {
          ...update,
          interviewQuestionId: 'interview-question-dataset',
          _id: 'answer-dataset',
          save: async () => {},
        }
        return savedAnswer
      },
      countDocuments: async () => 1,
      find: () => ({ lean: async () => [savedAnswer] }),
    }))
    restores.push(installModuleStub('../src/services/ai-analysis-service', {
      analyzeAnswer: async (request) => {
        analysisRequest = request
        return {
          technical_relevance: 70,
          concept_coverage: 71,
          answer_structure: 72,
          communication: 73,
          detected: [],
          missing: [],
          strengths: [],
          weaknesses: [],
          recommendations: [],
          source: 'deterministic',
          predicted_answer_quality_score: 65,
          model1_status: 'available',
          model2_evaluation: {
            status: 'available',
            context_source: 'exact_question_knowledge',
            context_status: 'dataset_unreviewed',
            scores,
          },
        }
      },
    }))
    restores.push(installModuleStub('../src/services/question-context-service', {
      prepareQuestionContext: async () => {
        contextGenerationCalls += 1
        throw new Error('Dataset-backed questions must not generate context')
      },
      prepareQuestionContexts: async (inputs) => {
        contextGenerationCalls += inputs.length
        return []
      },
    }))
    restores.push(installModuleStub('../src/repositories/report-repository', {
      createReport: async (report) => {
        createdReport = report
      },
      findReportByInterview: async () => null,
      listReports: async () => [],
    }))
    restores.push(installModuleStub('../src/services/interview-feedback-service', {
      interviewFeedbackService: { queueInterviewFeedback: () => ({ status: 'pending' }) },
    }))

    delete require.cache[enginePath]
    const { submitAnswer } = require('../src/services/interview-engine')
    const session = await submitAnswer(
      'interview-dataset-answer',
      'interview-question-dataset',
      'student-dataset-answer',
      {
        question_id: 'knowledge:NQ001_1',
        answer: { text: 'Objects combine state and behavior using encapsulation.' },
      },
    )

    assert.equal(contextGenerationCalls, 0)
    assert.equal(analysisRequest.questionId, 'knowledge:NQ001_1')
    assert.equal(analysisRequest.question, 'Define OOP. What are its key characteristics?')
    assert.equal(
      analysisRequest.answer,
      'Objects combine state and behavior using encapsulation.',
    )
    assert.deepEqual(analysisRequest.questionContext, {
      domain: 'Programming Fundamentals',
      topic: 'OOP',
      question_intent: 'definition',
      reference_answer: context.referenceAnswer,
      expected_concepts: 'encapsulation | inheritance | polymorphism',
    })
    assert.equal(analysisRequest.questionContextSource, 'exact_question_knowledge')
    assert.equal(analysisRequest.questionContextStatus, 'dataset_unreviewed')
    assert.equal(createdReport.analysis.answers[0].questionId, 'knowledge:NQ001_1')
    assert.equal(
      createdReport.analysis.answers[0].analysis.predicted_answer_quality_score,
      65,
    )
    assert.deepEqual(
      createdReport.analysis.answers[0].analysis.model2_evaluation.scores,
      scores,
    )
    assert.equal(session.questions[0].evaluationContext, undefined)
    assert.equal(savedAnswer.questionSnapshot.knowledgeDatasetId, 'NQ001_1')
  } finally {
    delete require.cache[enginePath]
    if (previousEngine) require.cache[enginePath] = previousEngine
    for (const restore of restores.reverse()) restore()
    console.warn = originalWarn
  }
})
