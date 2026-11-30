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

test('question ranking is unchanged and snapshots retain exact Question IDs', async () => {
  const restores = []
  const enginePath = require.resolve('../src/services/interview-engine')
  const previousEngine = require.cache[enginePath]
  const questions = [
    {
      _id: 'question-no-context',
      question: 'What is recursion?',
      difficulty: 'medium',
      type: 'technical',
    },
    {
      _id: 'question-sql',
      question: 'How do SQL query plans work?',
      difficulty: 'medium',
      type: 'technical',
    },
    {
      _id: 'question-high',
      question: 'Explain SQL database query optimization and indexing',
      difficulty: 'medium',
      type: 'technical',
      topicId: 'Database',
    },
  ]
  const interview = {
    _id: 'interview-selection',
    studentId: 'student-selection',
    companySnapshot: { name: 'Nexora' },
    roleSnapshot: { name: 'Database Developer' },
    currentQuestionIndex: 0,
    status: 'ready',
  }
  let insertedQuestions = []
  let prewarmedContextInputs = []

  try {
    restores.push(installModuleStub('mongoose', {
      connection: { readyState: 1 },
    }))
    restores.push(installModuleStub('../src/models/company', {
      findOne: () => ({ lean: async () => null }),
    }))
    restores.push(installModuleStub('../src/models/role', {
      findOne: () => ({ lean: async () => null }),
    }))
    restores.push(installModuleStub('../src/models/question', {
      find: () => ({ lean: async () => questions }),
    }))
    restores.push(installModuleStub('../src/models/interview', {
      create: async () => interview,
      findOne: () => ({
        ...interview,
        save: async () => {},
        lean: async () => interview,
      }),
    }))
    restores.push(installModuleStub('../src/models/interview-blueprint', {
      create: async () => ({ _id: 'blueprint-selection' }),
    }))
    restores.push(installModuleStub('../src/models/interview-question', {
      insertMany: async (items) => {
        insertedQuestions = items.map((item, index) => ({
          ...item,
          _id: `interview-question-${index}`,
        }))
      },
      findOne: () => ({
        ...insertedQuestions[0],
        save: async () => {},
      }),
      find: () => ({
        sort: () => ({ lean: async () => insertedQuestions }),
      }),
    }))
    restores.push(installModuleStub('../src/models/answer', {
      find: () => ({ lean: async () => [] }),
    }))
    restores.push(installModuleStub('../src/services/ai-analysis-service', {}))
    restores.push(installModuleStub('../src/services/question-context-service', {
      loadQuestionKnowledgeRecords: async () => [],
      prepareQuestionContext: async () => {
        throw new Error('Question selection must not prepare context')
      },
      prepareQuestionContexts: async (inputs) => {
        prewarmedContextInputs = inputs
      },
    }))
    restores.push(installModuleStub('../src/repositories/report-repository', {}))

    delete require.cache[enginePath]
    const { buildInterview, startInterview } = require('../src/services/interview-engine')
    const result = await buildInterview('student-selection', {
      company: 'Nexora',
      role: 'Database Developer',
      jobDescription: 'SQL query',
      difficulty: 'medium',
      durationMinutes: 30,
      questionCount: 10,
    })

    assert.deepEqual(
      insertedQuestions.map((item) => item.questionId),
      ['question-high', 'question-sql', 'question-no-context'],
    )
    assert.deepEqual(
      insertedQuestions.map((item) => item.questionSnapshot.questionId),
      ['question-high', 'question-sql', 'question-no-context'],
    )
    assert.equal(result.questions.length, 3)
    assert.ok(
      result.questions.some((item) => item.questionId === 'question-no-context'),
    )
    assert.equal(
      Object.hasOwn(insertedQuestions[0].questionSnapshot, 'referenceAnswer'),
      false,
    )
    assert.equal(prewarmedContextInputs.length, 0)
    await startInterview('interview-selection', 'student-selection')
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(
      prewarmedContextInputs.map((item) => item.questionId),
      ['question-high', 'question-sql', 'question-no-context'],
    )
  } finally {
    delete require.cache[enginePath]
    if (previousEngine) require.cache[enginePath] = previousEngine
    for (const restore of restores.reverse()) restore()
  }
})

test('selects knowledge questions through the existing pipeline and stores private context', async () => {
  const restores = []
  const enginePath = require.resolve('../src/services/interview-engine')
  const previousEngine = require.cache[enginePath]
  const databaseQuestions = [
    {
      _id: 'bank-oop',
      question: 'Define OOP. What are its key characteristics?',
      difficulty: 'medium',
      type: 'technical',
      skillId: 'Programming Fundamentals',
      topicId: 'OOP',
    },
    {
      _id: 'bank-recursion',
      question: 'Explain recursion.',
      difficulty: 'medium',
      type: 'technical',
    },
  ]
  const knowledgeRecords = [
    {
      questionId: 'NQ001_1',
      domain: 'Programming Fundamentals',
      topic: 'OOP',
      question: 'Define OOP. What are its key characteristics?',
      questionIntent: 'definition',
      referenceAnswer: 'OOP organizes software around objects.',
      expectedConcepts: ['encapsulation', 'inheritance'],
      difficulty: 'intermediate',
    },
    {
      questionId: 'NQ002_1',
      domain: 'Programming Fundamentals',
      topic: 'Encapsulation',
      question: 'Define Encapsulation.',
      questionIntent: 'definition',
      referenceAnswer: 'Encapsulation controls access to object state.',
      expectedConcepts: ['private fields', 'controlled state'],
      difficulty: 'intermediate',
    },
  ]
  const interview = {
    _id: 'interview-knowledge-selection',
    studentId: 'student-knowledge-selection',
    companySnapshot: { name: 'Nexora' },
    roleSnapshot: { name: 'Software Engineer' },
    status: 'ready',
    currentQuestionIndex: 0,
    save: async () => {},
    lean: async () => ({ ...interview }),
  }
  let insertedQuestions = []
  let prewarmedContextInputs = []

  try {
    restores.push(installModuleStub('mongoose', {
      connection: { readyState: 1 },
    }))
    restores.push(installModuleStub('../src/models/company', {
      findOne: () => ({ lean: async () => null }),
    }))
    restores.push(installModuleStub('../src/models/role', {
      findOne: () => ({ lean: async () => null }),
    }))
    restores.push(installModuleStub('../src/models/question', {
      find: () => ({ lean: async () => databaseQuestions }),
    }))
    restores.push(installModuleStub('../src/models/interview', {
      create: async () => interview,
      findOne: () => interview,
    }))
    restores.push(installModuleStub('../src/models/interview-blueprint', {
      create: async () => ({ _id: 'blueprint-knowledge-selection' }),
    }))
    restores.push(installModuleStub('../src/models/interview-question', {
      insertMany: async (items) => {
        insertedQuestions = items.map((item, index) => ({
          ...item,
          _id: `interview-question-${index}`,
        }))
      },
      findOne: () => ({
        ...insertedQuestions[0],
        save: async () => {},
      }),
      find: () => ({
        sort: () => ({ lean: async () => insertedQuestions }),
      }),
    }))
    restores.push(installModuleStub('../src/models/answer', {
      find: () => ({ lean: async () => [] }),
    }))
    restores.push(installModuleStub('../src/services/ai-analysis-service', {}))
    restores.push(installModuleStub('../src/services/question-context-service', {
      loadQuestionKnowledgeRecords: async () => knowledgeRecords,
      prepareQuestionContext: async () => {
        throw new Error('Selection must not generate question context')
      },
      prepareQuestionContexts: async (inputs) => {
        prewarmedContextInputs = inputs
        return []
      },
    }))
    restores.push(installModuleStub('../src/repositories/report-repository', {}))

    delete require.cache[enginePath]
    const { buildInterview, startInterview } = require('../src/services/interview-engine')
    const session = await buildInterview('student-knowledge-selection', {
      company: 'Nexora',
      role: 'Software Engineer',
      jobDescription: 'OOP encapsulation',
      difficulty: 'medium',
      durationMinutes: 30,
      questionCount: 10,
    })

    assert.deepEqual(
      insertedQuestions.map((item) => item.questionId),
      ['knowledge:NQ001_1', 'knowledge:NQ002_1', 'bank-recursion'],
    )
    assert.equal(insertedQuestions[0].questionSnapshot.knowledgeDatasetId, 'NQ001_1')
    assert.deepEqual(insertedQuestions[0].evaluationContext, {
      domain: 'Programming Fundamentals',
      topic: 'OOP',
      questionIntent: 'definition',
      referenceAnswer: 'OOP organizes software around objects.',
      expectedConcepts: ['encapsulation', 'inheritance'],
    })
    assert.equal(
      insertedQuestions[0].questionSnapshot.referenceAnswer,
      undefined,
    )
    assert.equal(
      insertedQuestions[0].questionSnapshot.expectedConcepts,
      undefined,
    )
    assert.equal(session.questions.length, 3)
    assert.equal(
      session.questions.some((item) => item.evaluationContext),
      false,
    )
    assert.equal(
      new Set(session.questions.map((item) => item.questionSnapshot.normalizedText)).size,
      session.questions.length,
    )
    await startInterview(interview._id, interview.studentId)
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(
      prewarmedContextInputs.map((item) => item.questionId),
      ['bank-recursion'],
    )
  } finally {
    delete require.cache[enginePath]
    if (previousEngine) require.cache[enginePath] = previousEngine
    for (const restore of restores.reverse()) restore()
  }
})
