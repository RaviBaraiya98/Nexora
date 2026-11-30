const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const QuestionEvaluationContext = require('../models/question-evaluation-context')
const {
  normalizeContext,
  normalizeText,
  validateGeneratedContext,
} = require('./question-context-validation')

const QUESTION_KNOWLEDGE_PATH = path.resolve(
  __dirname,
  '../../../datasets/nexora/question_aware_v2/data/question_knowledge.csv',
)
const MAX_CONTEXT_BATCH_SIZE = 5
const MAX_CONTEXT_BATCH_BYTES = 16 * 1024
const CONTEXT_GENERATION_REASONS = new Set([
  'context_provider_not_configured',
  'context_store_unavailable',
  'question_knowledge_unavailable',
])
const GEMINI_FAILURE_REASONS = new Set([
  'gemini_not_configured',
  'gemini_rate_limited',
  'gemini_authentication_failed',
  'gemini_access_denied',
  'gemini_invalid_request',
  'gemini_model_not_found',
  'gemini_timeout',
  'gemini_unavailable',
  'gemini_network_error',
  'gemini_provider_error',
  'gemini_invalid_response',
])

let knowledgeIndexPromise
let knowledgeRecordsPromise
let configuredProvider = null
const inFlight = new Map()

function normalizeExactQuestion(question) {
  return String(question || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function questionHash(question) {
  return crypto.createHash('sha256').update(normalizeExactQuestion(question)).digest('hex')
}

function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        field += character
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true
    } else if (character === ',') {
      row.push(field)
      field = ''
    } else if (character === '\n' || character === '\r') {
      row.push(field)
      field = ''
      if (row.some((value) => value !== '')) rows.push(row)
      row = []
      if (character === '\r' && source[index + 1] === '\n') index += 1
    } else {
      field += character
    }
  }

  if (quoted) throw new Error('Question knowledge CSV contains an unclosed quoted field')
  if (field || row.length) {
    row.push(field)
    if (row.some((value) => value !== '')) rows.push(row)
  }
  if (!rows.length) throw new Error('Question knowledge CSV is empty')

  const headers = rows[0]
  return rows.slice(1).map((values) => Object.fromEntries(
    headers.map((header, index) => [header, values[index] || '']),
  ))
}

function completeDatasetContext(row) {
  const context = {
    domain: row.domain?.trim(),
    topic: row.topic?.trim(),
    questionIntent: row.question_intent?.trim(),
    referenceAnswer: row.reference_answer?.trim(),
    expectedConcepts: (row.expected_concepts || '')
      .split('|')
      .map((concept) => concept.trim())
      .filter(Boolean),
  }
  return normalizeContext(context)
}

async function loadQuestionKnowledgeRecords() {
  if (!knowledgeRecordsPromise) {
    knowledgeRecordsPromise = fs.readFile(QUESTION_KNOWLEDGE_PATH, 'utf8')
      .then(parseCsv)
      .then((rows) => {
        if (!rows.length) {
          throw new Error('Question knowledge CSV contains no question records')
        }
        const ids = new Set()
        return rows.map((row) => {
          const questionId = row.question_id?.trim()
          const question = row.question?.trim()
          const context = completeDatasetContext(row)
          if (!questionId || !question || !context || !row.difficulty?.trim()) {
            throw new Error('Question knowledge CSV contains an incomplete question record')
          }
          if (ids.has(questionId)) {
            throw new Error('Question knowledge CSV contains duplicate question IDs')
          }
          ids.add(questionId)
          return {
            questionId,
            domain: context.domain,
            topic: context.topic,
            question,
            questionIntent: context.questionIntent,
            referenceAnswer: context.referenceAnswer,
            expectedConcepts: [...context.expectedConcepts],
            difficulty: row.difficulty.trim(),
          }
        })
      })
      .catch((error) => {
        knowledgeRecordsPromise = null
        throw error
      })
  }
  return (await knowledgeRecordsPromise).map((record) => ({
    ...record,
    expectedConcepts: [...record.expectedConcepts],
  }))
}

async function loadKnowledgeIndex() {
  if (!knowledgeIndexPromise) {
    knowledgeIndexPromise = loadQuestionKnowledgeRecords()
      .then((records) => {
        const byQuestion = new Map()
        const ambiguous = new Set()
        for (const record of records) {
          const key = normalizeExactQuestion(record.question)
          const context = {
            domain: record.domain,
            topic: record.topic,
            questionIntent: record.questionIntent,
            referenceAnswer: record.referenceAnswer,
            expectedConcepts: record.expectedConcepts,
          }
          if (byQuestion.has(key)) ambiguous.add(key)
          else byQuestion.set(key, context)
        }
        return { byQuestion, ambiguous }
      })
      .catch((error) => {
        knowledgeIndexPromise = null
        throw error
      })
  }
  return knowledgeIndexPromise
}

async function findExactDatasetContext(question) {
  const { byQuestion, ambiguous } = await loadKnowledgeIndex()
  const key = normalizeExactQuestion(question)
  if (ambiguous.has(key)) return { status: 'ambiguous' }
  const context = byQuestion.get(key)
  return context ? { status: 'matched', context } : { status: 'missing' }
}

async function getQuestionContextForReport(questionId, questionText) {
  if (!questionId || typeof questionText !== 'string' || !questionText.trim()) {
    return unavailable('question_identity_unavailable')
  }
  const expectedHash = questionHash(questionText)
  let cached
  try {
    cached = await readCachedContext(questionId, QuestionEvaluationContext)
  } catch {
    cached = null
  }
  const cachedResult = resultFromRecord(cached, expectedHash)
  if (cachedResult?.available) return cachedResult
  if (cachedResult?.reason === 'approved_context_stale') return cachedResult

  const datasetResult = await findExactDatasetContext(questionText).catch(() => ({
    status: 'unavailable',
  }))
  if (datasetResult.status !== 'matched') {
    return unavailable(
      datasetResult.status === 'ambiguous'
        ? 'ambiguous_question_knowledge'
        : 'reference_context_unavailable',
    )
  }
  return {
    available: true,
    context: {
      domain: datasetResult.context.domain,
      topic: datasetResult.context.topic,
      question_intent: datasetResult.context.questionIntent,
      reference_answer: datasetResult.context.referenceAnswer,
      expected_concepts: datasetResult.context.expectedConcepts.join(' | '),
    },
    contextSource: 'exact_question_knowledge',
    contextStatus: 'dataset_unreviewed',
  }
}

function resultFromRecord(record, expectedHash) {
  if (!record) return null
  if (record.questionTextHash !== expectedHash) {
    return record.status === 'approved'
      ? { available: false, reason: 'approved_context_stale' }
      : null
  }
  const context = normalizeContext(record.context)
  if (!context) {
    return { available: false, reason: 'cached_context_invalid' }
  }
  const wireContext = {
    domain: context.domain,
    topic: context.topic,
    question_intent: context.questionIntent,
    reference_answer: context.referenceAnswer,
    expected_concepts: context.expectedConcepts.join(' | '),
  }
  if (record.status === 'approved') {
    return {
      available: true,
      context: wireContext,
      contextSource: 'approved_question_context',
      contextStatus: 'approved',
    }
  }
  if (record.source === 'question_knowledge') {
    return {
      available: true,
      context: wireContext,
      contextSource: 'exact_question_knowledge',
      contextStatus: 'dataset_unreviewed',
    }
  }
  if (record.source !== 'provider') {
    return { available: false, reason: 'cached_context_invalid' }
  }
  const isGeminiContext = record.providerName === 'Google Gemini'
  return {
    available: true,
    context: wireContext,
    contextSource: isGeminiContext ? 'gemini_generated' : 'configured_provider',
    contextStatus: 'generated_unreviewed',
  }
}

async function readCachedContext(questionId, contextModel) {
  return contextModel.findOne({ questionId }).lean()
}

async function cacheContext({
  contextModel,
  questionId,
  questionTextHash,
  context,
  source,
  providerName,
  provenance,
  validation,
}) {
  const record = {
    questionTextHash,
    referenceAnswerHash: crypto.createHash('sha256')
      .update(normalizeText(context.referenceAnswer))
      .digest('hex'),
    context,
    source,
    status: 'generated',
    providerName: providerName || null,
    provenance: provenance || null,
    validation: validation || null,
    generatedAt: new Date(),
  }
  try {
    await contextModel.updateOne(
      { questionId, status: { $ne: 'approved' } },
      { $set: record, $setOnInsert: { questionId } },
      { upsert: true },
    )
  } catch (error) {
    if (error.code !== 11000) {
      console.warn('Question context cache write failed')
    }
  }

  try {
    return await readCachedContext(questionId, contextModel)
  } catch {
    console.warn('Question context cache read failed')
    return null
  }
}

async function hasDuplicateGeneratedAnswer(contextModel, questionId, referenceAnswer) {
  const referenceAnswerHash = crypto.createHash('sha256')
    .update(normalizeText(referenceAnswer))
    .digest('hex')
  return contextModel.exists({
    questionId: { $ne: questionId },
    source: 'provider',
    referenceAnswerHash,
  })
}

function unavailable(reason) {
  return { available: false, reason }
}

async function prepareUncached({
  questionId,
  questionText,
  metadata = {},
  provider = configuredProvider,
  contextModel = QuestionEvaluationContext,
}) {
  if (!questionId || typeof questionText !== 'string' || !questionText.trim()) {
    return unavailable('question_identity_unavailable')
  }

  const questionTextHash = questionHash(questionText)
  let cached
  let contextStoreFailed = false
  try {
    cached = await readCachedContext(questionId, contextModel)
  } catch {
    contextStoreFailed = true
  }
  const cachedResult = resultFromRecord(cached, questionTextHash)
  if (cachedResult) return cachedResult

  const datasetResult = await findExactDatasetContext(questionText).catch(() => ({
    status: 'unavailable',
  }))
  if (datasetResult.status === 'ambiguous') {
    return unavailable('ambiguous_question_knowledge')
  }
  if (datasetResult.status === 'matched') {
    const record = await cacheContext({
      contextModel,
      questionId,
      questionTextHash,
      context: datasetResult.context,
      source: 'question_knowledge',
      provenance: { file: 'question_knowledge.csv', match: 'exact_question_text' },
      validation: { exact_unambiguous_question_match: true },
    })
    const result = resultFromRecord(record, questionTextHash)
    return result || {
      available: true,
      context: {
        domain: datasetResult.context.domain,
        topic: datasetResult.context.topic,
        question_intent: datasetResult.context.questionIntent,
        reference_answer: datasetResult.context.referenceAnswer,
        expected_concepts: datasetResult.context.expectedConcepts.join(' | '),
      },
      contextSource: 'exact_question_knowledge',
      contextStatus: 'dataset_unreviewed',
    }
  }

  if (!provider || typeof provider.generate !== 'function') {
    return unavailable(
      contextStoreFailed
        ? 'context_store_unavailable'
        : datasetResult.status === 'unavailable'
          ? 'question_knowledge_unavailable'
          : 'context_provider_not_configured',
    )
  }

  let generated
  try {
    generated = await provider.generate({
      questionId: String(questionId),
      question: questionText.trim(),
      metadata,
    })
  } catch (error) {
    const allowedReasons = new Set([
      'gemini_not_configured',
      'gemini_rate_limited',
      'gemini_authentication_failed',
      'gemini_access_denied',
      'gemini_invalid_request',
      'gemini_model_not_found',
      'gemini_timeout',
      'gemini_unavailable',
      'gemini_network_error',
      'gemini_provider_error',
      'gemini_invalid_response',
    ])
    if (allowedReasons.has(error?.reason)) {
      console.warn('Gemini question context generation failed', {
        questionId: String(questionId),
        model: error.model || null,
        status: Number.isInteger(Number(error.status)) ? Number(error.status) : null,
        providerCode: /^[A-Za-z0-9._-]{1,80}$/.test(String(error.providerCode || ''))
          ? String(error.providerCode)
          : null,
        retryCount: Number.isInteger(Number(error.retryCount))
          ? Number(error.retryCount)
          : 0,
        reason: error.reason,
      })
    }
    return unavailable(
      allowedReasons.has(error?.reason)
        ? error.reason
        : 'context_provider_failed',
    )
  }

  const validation = validateGeneratedContext(questionText, generated?.context)
  if (!validation.valid) return unavailable(validation.reason)
  if (
    await hasDuplicateGeneratedAnswer(
      contextModel,
      questionId,
      validation.context.referenceAnswer,
    )
  ) {
    return unavailable('generated_reference_answer_reused')
  }

  const record = await cacheContext({
    contextModel,
    questionId,
    questionTextHash,
    context: validation.context,
    source: 'provider',
    providerName: generated.providerName,
    provenance: generated.provenance,
    validation: validation.checks,
  })
  if (!record) return unavailable('context_store_unavailable')
  const result = resultFromRecord(record, questionTextHash)
  return result || {
    available: true,
    context: {
      domain: validation.context.domain,
      topic: validation.context.topic,
      question_intent: validation.context.questionIntent,
      reference_answer: validation.context.referenceAnswer,
      expected_concepts: validation.context.expectedConcepts.join(' | '),
    },
    contextSource: 'configured_provider',
    contextStatus: 'generated_unreviewed',
  }
}

function contextKey(input) {
  return `${String(input?.questionId || '')}:${questionHash(input?.questionText || '')}`
}

function contextBatches(inputs) {
  const batches = []
  let batch = []
  let bytes = 0
  for (const input of inputs) {
    const inputBytes = Buffer.byteLength(JSON.stringify({
      question_id: String(input.questionId),
      question: input.questionText,
      metadata: input.metadata || {},
    }), 'utf8')
    if (
      batch.length
      && (
        batch.length >= MAX_CONTEXT_BATCH_SIZE
        || bytes + inputBytes > MAX_CONTEXT_BATCH_BYTES
      )
    ) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(input)
    bytes += inputBytes
  }
  if (batch.length) batches.push(batch)
  return batches
}

async function prepareContextsUncached(inputs, provider, contextModel) {
  const results = new Map()
  const needsGeneration = []
  const lookups = await Promise.all(inputs.map(async (input) => ({
    input,
    result: await prepareUncached({
      ...input,
      provider: null,
      contextModel,
    }),
  })))

  for (const { input, result } of lookups) {
    const key = contextKey(input)
    if (result.available || !CONTEXT_GENERATION_REASONS.has(result.reason)) {
      results.set(key, result)
    } else {
      needsGeneration.push(input)
    }
  }
  if (!needsGeneration.length) return results

  if (typeof provider?.generateContextBatch !== 'function') {
    await Promise.all(needsGeneration.map(async (input) => {
      const result = await prepareUncached({
        ...input,
        provider,
        contextModel,
      })
      results.set(contextKey(input), result)
    }))
    return results
  }

  let abortReason = null
  for (const batch of contextBatches(needsGeneration)) {
    if (abortReason) {
      for (const input of batch) {
        results.set(contextKey(input), unavailable(abortReason))
      }
      continue
    }

    try {
      const generated = await provider.generateContextBatch(batch.map((input) => ({
        questionId: String(input.questionId),
        question: input.questionText.trim(),
        metadata: input.metadata || {},
      })))
      const generatedById = new Map(
        (Array.isArray(generated) ? generated : []).map((item) => [
          String(item.questionId || ''),
          item,
        ]),
      )
      if (
        generatedById.size !== batch.length
        || batch.some((input) => !generatedById.has(String(input.questionId)))
      ) {
        throw Object.assign(new Error('Invalid context batch response'), {
          reason: 'gemini_invalid_response',
        })
      }

      for (const input of batch) {
        const key = contextKey(input)
        const generatedContext = generatedById.get(String(input.questionId))
        const validation = validateGeneratedContext(
          input.questionText,
          generatedContext.context,
        )
        if (!validation.valid) {
          results.set(key, unavailable(validation.reason))
          continue
        }
        if (
          await hasDuplicateGeneratedAnswer(
            contextModel,
            input.questionId,
            validation.context.referenceAnswer,
          )
        ) {
          results.set(key, unavailable('generated_reference_answer_reused'))
          continue
        }

        const record = await cacheContext({
          contextModel,
          questionId: String(input.questionId),
          questionTextHash: questionHash(input.questionText),
          context: validation.context,
          source: 'provider',
          providerName: generatedContext.providerName,
          provenance: generatedContext.provenance,
          validation: validation.checks,
        })
        const result = resultFromRecord(record, questionHash(input.questionText))
        results.set(key, result || unavailable('context_store_unavailable'))
      }
    } catch (error) {
      const reason = GEMINI_FAILURE_REASONS.has(error?.reason)
        ? error.reason
        : 'context_provider_failed'
      console.warn('Gemini question context batch failed', {
        questionIds: batch.map((input) => String(input.questionId)),
        model: error?.model || null,
        status: Number.isInteger(Number(error?.status)) ? Number(error.status) : null,
        providerCode: /^[A-Za-z0-9._-]{1,80}$/.test(String(error?.providerCode || ''))
          ? String(error.providerCode)
          : null,
        retryCount: Number.isInteger(Number(error?.retryCount))
          ? Number(error.retryCount)
          : 0,
        reason,
      })
      for (const input of batch) results.set(contextKey(input), unavailable(reason))
      if (
        reason === 'gemini_rate_limited'
        || [
          'gemini_not_configured',
          'gemini_authentication_failed',
          'gemini_access_denied',
          'gemini_invalid_request',
          'gemini_model_not_found',
        ].includes(reason)
      ) {
        abortReason = reason
      }
    }
  }
  return results
}

async function prepareQuestionContexts(inputs, options = {}) {
  if (!Array.isArray(inputs)) return []
  const provider = options.provider === undefined ? configuredProvider : options.provider
  const contextModel = options.contextModel || QuestionEvaluationContext
  const promisesByKey = new Map()
  const newInputs = []

  for (const input of inputs) {
    const key = contextKey(input)
    if (promisesByKey.has(key)) continue
    const existing = inFlight.get(key)
    if (existing) promisesByKey.set(key, existing)
    else newInputs.push(input)
  }

  if (newInputs.length) {
    const batchPromise = Promise.resolve()
      .then(() => prepareContextsUncached(newInputs, provider, contextModel))
      .catch(() => new Map(newInputs.map((input) => [
        contextKey(input),
        unavailable('context_provider_failed'),
      ])))
    for (const input of newInputs) {
      const key = contextKey(input)
      let questionPromise
      questionPromise = batchPromise
        .then((results) => results.get(key) || unavailable('context_provider_failed'))
        .finally(() => {
          if (inFlight.get(key) === questionPromise) inFlight.delete(key)
        })
      inFlight.set(key, questionPromise)
      promisesByKey.set(key, questionPromise)
    }
  }

  return Promise.all(inputs.map((input) => (
    promisesByKey.get(contextKey(input)) || Promise.resolve(unavailable('context_provider_failed'))
  )))
}

async function prepareQuestionContext(input, options = {}) {
  const [result] = await prepareQuestionContexts([input], options)
  return result
}

function configureQuestionContextProvider(provider) {
  if (provider !== null && typeof provider?.generate !== 'function') {
    throw new TypeError('Question context provider must implement generate(input)')
  }
  configuredProvider = provider
}

function resetQuestionContextCaches() {
  knowledgeIndexPromise = null
  knowledgeRecordsPromise = null
  inFlight.clear()
}

module.exports = {
  configureQuestionContextProvider,
  findExactDatasetContext,
  getQuestionContextForReport,
  loadQuestionKnowledgeRecords,
  parseCsv,
  prepareQuestionContext,
  prepareQuestionContexts,
  questionHash,
  resetQuestionContextCaches,
}
