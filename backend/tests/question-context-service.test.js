const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { afterEach, test } = require('node:test')
const {
  findExactDatasetContext,
  loadQuestionKnowledgeRecords,
  prepareQuestionContext,
  prepareQuestionContexts,
  questionHash,
  resetQuestionContextCaches,
} = require('../src/services/question-context-service')
const { normalizeText } = require('../src/services/question-context-validation')

function createContextModel(initial = []) {
  const records = new Map(initial.map((record) => [String(record.questionId), { ...record }]))
  return {
    records,
    findOne: ({ questionId }) => ({
      lean: async () => {
        const record = records.get(String(questionId))
        return record ? { ...record } : null
      },
    }),
    updateOne: async (filter, update) => {
      const key = String(filter.questionId)
      const existing = records.get(key)
      if (existing?.status === 'approved' && filter.status?.$ne === 'approved') {
        return { matchedCount: 0 }
      }
      records.set(key, {
        ...existing,
        ...update.$set,
        questionId: key,
      })
      return { matchedCount: 1 }
    },
    exists: async (filter) => [...records.values()].some((record) => (
      String(record.questionId) !== String(filter.questionId.$ne)
      && record.source === filter.source
      && record.referenceAnswerHash === filter.referenceAnswerHash
    )),
  }
}

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

const generatedContext = {
  domain: 'Database Systems',
  topic: 'B-tree database indexes',
  questionIntent: 'Explain how indexes reduce lookup work',
  referenceAnswer: 'A B-tree index keeps indexed keys ordered across balanced tree nodes, so searches follow a logarithmic path instead of scanning every table row. Updates maintain node balance and the index adds storage and write cost.',
  expectedConcepts: [
    'ordered keys',
    'balanced tree nodes',
    'logarithmic path',
    'storage and write cost',
  ],
}

afterEach(() => resetQuestionContextCaches())

test('finds a complete question-knowledge entry by exact question text', async () => {
  const result = await findExactDatasetContext(
    '  Define OOP.   What are its key characteristics? ',
  )

  assert.equal(result.status, 'matched')
  assert.equal(result.context.domain, 'Programming Fundamentals')
  assert.ok(result.context.referenceAnswer)
  assert.ok(result.context.expectedConcepts.length)

  const nearMatch = await findExactDatasetContext(
    'Define OOP. What are its key characteristics? Explain why.',
  )
  assert.equal(nearMatch.status, 'missing')
})

test('loads all question knowledge records with stable IDs and complete evaluation context', async () => {
  const records = await loadQuestionKnowledgeRecords()

  assert.equal(records.length, 390)
  assert.equal(new Set(records.map((record) => record.questionId)).size, 390)
  assert.equal(records[0].questionId, 'NQ001_1')
  assert.equal(records[0].domain, 'Programming Fundamentals')
  assert.equal(records[0].topic, 'OOP')
  assert.equal(records[0].questionIntent, 'definition')
  assert.ok(records[0].question)
  assert.ok(records[0].referenceAnswer)
  assert.ok(records[0].expectedConcepts.length)
})

test('caches a successful new-question provider result and reuses it', async () => {
  const questionId = 'question-provider-1'
  const questionText = 'How do B-tree indexes locate database rows efficiently?'
  const contextModel = createContextModel()
  let providerCalls = 0
  const provider = {
    generate: async () => {
      providerCalls += 1
      return {
        context: generatedContext,
        providerName: 'test-local-provider',
        provenance: { source: 'test fixture' },
      }
    },
  }

  const first = await prepareQuestionContext(
    { questionId, questionText },
    { contextModel, provider },
  )
  const second = await prepareQuestionContext(
    { questionId, questionText },
    { contextModel, provider },
  )

  assert.equal(first.available, true)
  assert.equal(first.contextStatus, 'generated_unreviewed')
  assert.equal(first.context.expected_concepts, generatedContext.expectedConcepts.join(' | '))
  assert.deepEqual(second, first)
  assert.equal(providerCalls, 1)
  assert.equal(contextModel.records.size, 1)
})

test('prepares missing interview contexts in one batch while preserving approved context', async () => {
  const approvedQuestion = {
    questionId: 'approved-batch-question',
    questionText: 'How do B-tree indexes locate database rows efficiently?',
  }
  const pendingQuestion = {
    questionId: 'generated-batch-question',
    questionText: 'How do B-tree indexes locate database rows efficiently?',
  }
  const approved = {
    questionId: approvedQuestion.questionId,
    questionTextHash: questionHash(approvedQuestion.questionText),
    referenceAnswerHash: hash(normalizeText(generatedContext.referenceAnswer)),
    context: generatedContext,
    source: 'human',
    status: 'approved',
  }
  const contextModel = createContextModel([approved])
  let batchCalls = 0
  const provider = {
    generateContextBatch: async (inputs) => {
      batchCalls += 1
      assert.deepEqual(inputs.map((input) => input.questionId), [
        pendingQuestion.questionId,
      ])
      return inputs.map((input) => ({
        questionId: input.questionId,
        context: {
          ...generatedContext,
          reference_answer: `${generatedContext.referenceAnswer} This generated response is for ${input.questionId}.`,
        },
        providerName: 'Google Gemini',
        provenance: { provider: 'Google Gemini', model: 'test-model' },
      }))
    },
  }

  const results = await prepareQuestionContexts(
    [approvedQuestion, pendingQuestion],
    { contextModel, provider },
  )

  assert.equal(batchCalls, 1)
  assert.equal(results[0].contextSource, 'approved_question_context')
  assert.equal(results[1].contextSource, 'gemini_generated')
  assert.equal(results[1].contextStatus, 'generated_unreviewed')
  assert.equal(contextModel.records.get(approvedQuestion.questionId).status, 'approved')
})

test('marks cached Gemini context as generated and unreviewed', async () => {
  const contextModel = createContextModel()
  const result = await prepareQuestionContext(
    {
      questionId: 'question-gemini-context',
      questionText: 'How do B-tree indexes locate database rows efficiently?',
    },
    {
      contextModel,
      provider: {
        generate: async () => ({
          context: generatedContext,
          providerName: 'Google Gemini',
          provenance: { provider: 'Google Gemini', model: 'test-model' },
        }),
      },
    },
  )

  assert.equal(result.available, true)
  assert.equal(result.contextSource, 'gemini_generated')
  assert.equal(result.contextStatus, 'generated_unreviewed')
  assert.equal(contextModel.records.get('question-gemini-context').status, 'generated')
})

test('does not replace an approved context or regenerate it', async () => {
  const questionId = 'question-approved-1'
  const questionText = 'How do B-tree indexes locate database rows efficiently?'
  const approved = {
    questionId,
    questionTextHash: questionHash(questionText),
    referenceAnswerHash: hash(normalizeText(generatedContext.referenceAnswer)),
    context: generatedContext,
    source: 'human',
    status: 'approved',
  }
  const contextModel = createContextModel([approved])
  const provider = {
    generate: async () => {
      throw new Error('Approved context must short-circuit generation')
    },
  }

  const result = await prepareQuestionContext(
    { questionId, questionText },
    { contextModel, provider },
  )

  assert.equal(result.available, true)
  assert.equal(result.contextSource, 'approved_question_context')
  assert.equal(result.contextStatus, 'approved')
  assert.equal(contextModel.records.get(questionId).status, 'approved')
})

test('reports unavailable when no provider is configured for a new question', async () => {
  const result = await prepareQuestionContext(
    {
      questionId: 'question-no-provider',
      questionText: 'How does a novel database protocol reconcile writes?',
    },
    { contextModel: createContextModel(), provider: null },
  )

  assert.equal(result.available, false)
  assert.equal(result.reason, 'context_provider_not_configured')
})

test('provider failures and invalid or irrelevant contexts fail closed', async (t) => {
  const base = {
    questionId: 'question-invalid',
    questionText: 'How do B-tree indexes locate database rows efficiently?',
  }
  const contextModel = createContextModel()
  const failingProvider = {
    generate: async () => {
      throw new Error('Do not expose provider details')
    },
  }
  const failed = await prepareQuestionContext(base, {
    contextModel,
    provider: failingProvider,
  })
  assert.equal(failed.reason, 'context_provider_failed')

  await t.test('rejects missing generated fields', async () => {
    const invalid = await prepareQuestionContext(base, {
      contextModel,
      provider: { generate: async () => ({ context: { domain: 'Database Systems' } }) },
    })
    assert.equal(invalid.reason, 'generated_context_incomplete')
  })

  await t.test('rejects an unrelated reference answer', async () => {
    const irrelevant = await prepareQuestionContext(
      { ...base, questionId: 'question-irrelevant' },
      {
        contextModel,
        provider: {
          generate: async () => ({
            context: {
              ...generatedContext,
              topic: 'Web page styling',
              referenceAnswer: 'CSS controls the presentation of web pages using selectors and style declarations.',
              expectedConcepts: ['selectors', 'style declarations'],
            },
          }),
        },
      },
    )
    assert.equal(irrelevant.reason, 'reference_answer_not_relevant')
  })

  await t.test('topic overlap cannot substitute for a relevant reference answer', async () => {
    const irrelevant = await prepareQuestionContext(
      { ...base, questionId: 'question-topic-only-overlap' },
      {
        contextModel,
        provider: {
          generate: async () => ({
            context: {
              ...generatedContext,
              topic: 'B-tree database indexes',
              referenceAnswer: 'CSS controls the presentation of web pages using selectors and style declarations.',
              expectedConcepts: ['selectors', 'style declarations'],
            },
          }),
        },
      },
    )
    assert.equal(irrelevant.reason, 'reference_answer_not_relevant')
  })
})

test('preserves classified Gemini provider failures in context availability', async () => {
  const result = await prepareQuestionContext(
    {
      questionId: 'question-provider-denied',
      questionText: 'How does a novel database protocol reconcile writes?',
    },
    {
      contextModel: createContextModel(),
      provider: {
        generate: async () => {
          throw Object.assign(new Error('Private provider response'), {
            reason: 'gemini_access_denied',
          })
        },
      },
    },
  )

  assert.equal(result.available, false)
  assert.equal(result.reason, 'gemini_access_denied')
})

test('does not use a generated context when its cache cannot be persisted', async () => {
  const contextModel = {
    findOne: () => ({ lean: async () => null }),
    updateOne: async () => {
      throw new Error('Database details must stay server-side')
    },
    exists: async () => false,
  }
  const result = await prepareQuestionContext(
    {
      questionId: 'question-cache-failure',
      questionText: 'How do B-tree indexes locate database rows efficiently?',
    },
    {
      contextModel,
      provider: { generate: async () => ({ context: generatedContext }) },
    },
  )

  assert.equal(result.available, false)
  assert.equal(result.reason, 'context_store_unavailable')
})

test('rejects a reused generated reference answer for a different question', async () => {
  const existingQuestionId = 'question-generated-existing'
  const referenceAnswerHash = hash(normalizeText(generatedContext.referenceAnswer))
  const contextModel = createContextModel([{
    questionId: existingQuestionId,
    source: 'provider',
    status: 'generated',
    referenceAnswerHash,
  }])

  const result = await prepareQuestionContext(
    {
      questionId: 'question-generated-duplicate',
      questionText: 'How do B-tree indexes locate database rows efficiently?',
    },
    {
      contextModel,
      provider: { generate: async () => ({ context: generatedContext }) },
    },
  )

  assert.equal(result.available, false)
  assert.equal(result.reason, 'generated_reference_answer_reused')
  assert.equal(contextModel.records.size, 1)
})

test('coalesces concurrent generation and prevents duplicate context records', async () => {
  const contextModel = createContextModel()
  const question = {
    questionId: 'question-concurrent',
    questionText: 'How do B-tree indexes locate database rows efficiently?',
  }
  let providerCalls = 0
  const provider = {
    generate: async () => {
      providerCalls += 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { context: generatedContext }
    },
  }

  const [first, second] = await Promise.all([
    prepareQuestionContext(question, { contextModel, provider }),
    prepareQuestionContext(question, { contextModel, provider }),
  ])

  assert.equal(first.available, true)
  assert.deepEqual(second, first)
  assert.equal(providerCalls, 1)
  assert.equal(contextModel.records.size, 1)
})
