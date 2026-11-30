const crypto = require('node:crypto')
const {
  getQuestionContextForReport,
} = require('./question-context-service')
const Answer = require('../models/answer')
const {
  OVERALL_SUMMARY_PROMPT_VERSION,
  QUESTION_FEEDBACK_PROMPT_VERSION,
  geminiService,
} = require('./gemini-service')
const reportRepository = require('../repositories/report-repository')

const FEEDBACK_FINGERPRINT_VERSION = 'feedback-fingerprint-v1'
const MAX_SINGLE_REQUEST_BYTES = 24 * 1024
const MAX_SINGLE_REQUEST_QUESTIONS = 10
const MAX_FEEDBACK_BATCH_BYTES = 16 * 1024
const MAX_FEEDBACK_BATCH_SIZE = 4
const TERMINAL_PROVIDER_FAILURES = new Set([
  'gemini_not_configured',
  'gemini_authentication_failed',
  'gemini_access_denied',
  'gemini_invalid_request',
  'gemini_model_not_found',
])
const GEMINI_FAILURE_REASONS = new Set([
  ...TERMINAL_PROVIDER_FAILURES,
  'gemini_rate_limited',
  'gemini_timeout',
  'gemini_unavailable',
  'gemini_network_error',
  'gemini_provider_error',
  'gemini_invalid_response',
])

function splitConcepts(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string')
  if (typeof value !== 'string') return []
  return value.split(/\s*\|\s*|\s*;\s*/).map((item) => item.trim()).filter(Boolean)
}

function reportContextSource(item) {
  return item.analysis?.model2_evaluation?.context_source
    || item.context_source
    || 'unavailable'
}

function feedbackInput(item, contextResult, identity) {
  const analysis = item.analysis || {}
  const contextSource = contextResult?.available
    ? contextResult.contextSource
    : reportContextSource(item)
  const reliable = Boolean(
    contextResult?.available
    && contextSource === 'approved_question_context'
  )
  const model2Evaluation = analysis.model2_evaluation || {
    status: 'unavailable',
    reason: 'evaluation_not_stored',
  }
  const model1Result = {
    status: analysis.model1_status || (
      analysis.predicted_answer_quality_score !== null
      && analysis.predicted_answer_quality_score !== undefined
      && Number.isFinite(Number(analysis.predicted_answer_quality_score))
        ? 'available'
        : 'unavailable'
    ),
    predicted_answer_quality_score: analysis.predicted_answer_quality_score ?? null,
  }
  return {
    analysisIdentity: identity,
    question: item.question || item.questionSnapshot?.text || '',
    candidateAnswer: item.answer || item.answerText || '',
    model1Result,
    model1Scale: { minimum: 0, maximum: 90 },
    model2Evaluation,
    model2Scale: { minimum: 0, maximum: 100 },
    deterministicAnalysis: {
      technical_relevance: analysis.technical_relevance ?? null,
      concept_coverage: analysis.concept_coverage ?? null,
      answer_structure: analysis.answer_structure ?? null,
      communication: analysis.communication ?? null,
      detected: analysis.detected || [],
      missing: analysis.missing || [],
      strengths: analysis.strengths || [],
      weaknesses: analysis.weaknesses || [],
      recommendations: analysis.recommendations || [],
    },
    contextSource,
    contextStatus: contextResult?.contextStatus
      || analysis.model2_evaluation?.context_status
      || item.context_status
      || 'unavailable',
    contextReason: contextResult?.reason
      || analysis.model2_evaluation?.reason
      || item.context_reason
      || null,
    reliableReferenceContext: reliable
      ? {
          ...contextResult.context,
          expected_concepts: splitConcepts(contextResult.context.expected_concepts),
        }
      : null,
  }
}

function summaryInput(analysis, interviewId) {
  const missedCounts = new Map()
  const answers = (analysis.answers || []).map((item) => {
    const feedback = item.gemini_feedback
    if (feedback?.reliable_context_used && item.gemini_feedback_status === 'completed') {
      for (const missing of feedback.missing_concepts || []) {
        const concept = typeof missing === 'string' ? missing : missing.concept
        const key = concept.toLowerCase()
        const entry = missedCounts.get(key) || { concept, question_ids: [], count: 0 }
        entry.question_ids.push(String(item.questionId || item.question_id || ''))
        entry.count += 1
        missedCounts.set(key, entry)
      }
    }
    return {
      question_id: String(item.questionId || item.question_id || ''),
      answer_id: String(item.answerId || item.answer_id || ''),
      question_number: item.questionNumber || null,
      question: item.question || '',
      answer: item.answer || '',
      model1: {
        status: item.analysis?.model1_status || 'unavailable',
        score: item.analysis?.predicted_answer_quality_score ?? null,
        scale: { minimum: 0, maximum: 90 },
      },
      model2: item.analysis?.model2_evaluation || {
        status: 'unavailable',
        reason: 'evaluation_not_stored',
      },
      model2_scale: { minimum: 0, maximum: 100 },
      deterministic_analysis: {
        strengths: item.analysis?.strengths || [],
        weaknesses: item.analysis?.weaknesses || [],
        recommendations: item.analysis?.recommendations || [],
      },
      context_source: reportContextSource(item),
      context_status: item.analysis?.model2_evaluation?.context_status
        || item.context_status
        || 'unavailable',
      context_reason: item.analysis?.model2_evaluation?.reason
        || item.context_reason
        || null,
      gemini_feedback: item.gemini_feedback_status === 'completed' ? feedback || null : null,
      gemini_feedback_status: item.gemini_feedback_status || 'pending',
    }
  })

  return {
    interview_id: String(interviewId || ''),
    interview_role: analysis.interview_context?.role || null,
    questions_and_answers: answers,
    repeatedly_missed_concepts: [...missedCounts.values()]
      .filter((entry) => entry.count >= 2)
      .map(({ concept, question_ids }) => ({ concept, question_ids })),
  }
}

function stableSerialize(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableSerialize(value[key])}`
    )).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(stableSerialize(value)).digest('hex')
}

function legacyAnswerId(interviewId, questionId, question, answer) {
  return `legacy-${fingerprint({ interviewId, questionId, question, answer })}`
}

async function resolveAnswerId(userId, interviewId, item, questionId, questionText) {
  const savedId = item.answerId || item.answer_id
  if (savedId) return String(savedId)
  if (Answer.db?.readyState === 1 && questionId) {
    try {
      const savedAnswer = await Answer.findOne({
        interviewId,
        studentId: userId,
        questionId: String(questionId),
      }).select('_id').lean()
      if (savedAnswer?._id) return String(savedAnswer._id)
    } catch {
      return legacyAnswerId(interviewId, questionId, questionText, item.answer)
    }
  }
  return legacyAnswerId(interviewId, questionId, questionText, item.answer)
}

function summarizeStatus(analysis) {
  const answers = analysis.answers || []
  const completedAnswers = answers.filter(
    (item) => item.gemini_feedback_status === 'completed',
  ).length
  const summaryComplete = analysis.gemini_overall_summary_status === 'completed'
  if (summaryComplete && completedAnswers === answers.length) return 'completed'
  const savedAnswers = answers.filter((item) => item.gemini_feedback).length
  if (summaryComplete || savedAnswers > 0) return 'partial'
  const reasons = [
    analysis.gemini_feedback_reason,
    analysis.gemini_overall_summary_reason,
    ...answers.map((item) => item.gemini_feedback_reason),
  ].filter(Boolean)
  return reasons.length && reasons.every((reason) => reason === 'gemini_not_configured')
    ? 'unavailable'
    : 'failed'
}

function failureReason(error) {
  return GEMINI_FAILURE_REASONS.has(error?.reason)
    ? error.reason
    : 'gemini_unavailable'
}

function feedbackBatches(pending, summaryContext) {
  if (!pending.length) return { batches: [], includeSummary: false }
  const totalBytes = Buffer.byteLength(
    stableSerialize({
      questions: pending.map((item) => item.input),
      interview_context: summaryContext,
    }),
    'utf8',
  )
  if (
    pending.length <= MAX_SINGLE_REQUEST_QUESTIONS
    && totalBytes <= MAX_SINGLE_REQUEST_BYTES
  ) {
    return { batches: [pending], includeSummary: true }
  }

  const batches = []
  let batch = []
  let batchBytes = 0
  for (const entry of pending) {
    const entryBytes = Buffer.byteLength(stableSerialize(entry.input), 'utf8')
    if (
      batch.length
      && (
        batch.length >= MAX_FEEDBACK_BATCH_SIZE
        || batchBytes + entryBytes > MAX_FEEDBACK_BATCH_BYTES
      )
    ) {
      batches.push(batch)
      batch = []
      batchBytes = 0
    }
    batch.push(entry)
    batchBytes += entryBytes
  }
  if (batch.length) batches.push(batch)
  return { batches, includeSummary: false }
}

function safeFailureMessage(reason) {
  const messages = {
    gemini_not_configured: 'Gemini is not configured.',
    gemini_rate_limited: 'Gemini rate limit or quota was reached.',
    gemini_authentication_failed: 'Gemini rejected the configured credentials.',
    gemini_access_denied: 'Gemini access is denied for this project or model.',
    gemini_invalid_request: 'Gemini rejected the request as invalid.',
    gemini_model_not_found: 'The configured Gemini model is unavailable.',
    gemini_timeout: 'Gemini request timed out.',
    gemini_network_error: 'A network error interrupted the Gemini request.',
    gemini_provider_error: 'Gemini returned a provider-side error.',
    gemini_invalid_response: 'Gemini returned a response that failed validation.',
    gemini_unavailable: 'Gemini feedback is unavailable.',
  }
  return messages[reason] || 'Gemini feedback failed.'
}

function logGeminiFailure(logger, error, gemini, interviewId) {
  const reason = failureReason(error)
  const status = Number(error?.status)
  logger.warn('Gemini interview feedback request failed', {
    interviewId: String(interviewId),
    model: gemini.model || null,
    reason,
    status: Number.isInteger(status) && status > 0 ? status : null,
    providerCode: /^[A-Za-z0-9._-]{1,80}$/.test(String(error?.providerCode || ''))
      ? String(error.providerCode)
      : null,
    retryCount: Number.isInteger(Number(error?.retryCount))
      ? Number(error.retryCount)
      : 0,
    message: safeFailureMessage(reason),
  })
}

function createInterviewFeedbackService({
  gemini = geminiService,
  reports = reportRepository,
  getContext = getQuestionContextForReport,
  scheduler = setImmediate,
  logger = console,
} = {}) {
  async function persist(userId, interviewId, report, analysis) {
    const updated = await reports.updateReportAnalysis(userId, interviewId, analysis)
    if (!updated) throw new Error('Interview report could not be updated')
    report.analysis = analysis
  }

  async function processInterviewFeedback(userId, interviewId, { force = false } = {}) {
    let report
    let analysis
    try {
      report = await reports.claimGeminiFeedback(userId, interviewId, { force })
      if (!report) return { status: 'not_claimed' }

      analysis = report.analysis || {}
      analysis.answers = Array.isArray(analysis.answers) ? analysis.answers : []
      analysis.gemini_feedback_status = 'processing'
      analysis.gemini_feedback_started_at = new Date()
      analysis.gemini_feedback_reason = null
      analysis.gemini_overall_summary_status ||= 'pending'
      await persist(userId, interviewId, report, analysis)

      const pending = []
      for (let index = 0; index < analysis.answers.length; index += 1) {
        const item = analysis.answers[index]
        const questionId = item.questionId || item.question_id
        const questionText = item.question || item.questionSnapshot?.text || ''
        if (!questionId) {
          item.gemini_feedback_status = item.gemini_feedback ? 'stale' : 'unavailable'
          item.gemini_feedback_reason = 'question_identity_unavailable'
          continue
        }

        const answerId = await resolveAnswerId(
          userId,
          interviewId,
          item,
          questionId,
          questionText,
        )
        let contextResult = null
        try {
          contextResult = await getContext(questionId, questionText)
        } catch {
          contextResult = { available: false, reason: 'reference_context_unavailable' }
        }
        const identity = {
          interviewId: String(interviewId),
          answerId,
          questionId: String(questionId),
          questionNumber: Number(item.questionNumber) || index + 1,
        }
        const input = feedbackInput(item, contextResult, identity)
        const answerFingerprint = fingerprint({
          version: FEEDBACK_FINGERPRINT_VERSION,
          promptVersion: QUESTION_FEEDBACK_PROMPT_VERSION,
          model: gemini.model || null,
          input,
        })
        if (
          !force
          && item.gemini_feedback_status === 'completed'
          && item.gemini_feedback_fingerprint === answerFingerprint
        ) continue

        item.gemini_feedback_status = item.gemini_feedback ? 'stale' : 'processing'
        item.gemini_feedback_reason = null
        pending.push({
          item,
          input,
          identity,
          answerFingerprint,
          contextResult,
        })
      }
      analysis.gemini_overall_summary_status = (
        force
        || pending.length
        || analysis.gemini_overall_summary_status !== 'completed'
      )
        ? (analysis.gemini_overall_summary ? 'stale' : 'pending')
        : 'completed'
      await persist(userId, interviewId, report, analysis)

      let abortReason = null
      let combinedSummary = null
      if (pending.length && !gemini.isConfigured()) {
        abortReason = 'gemini_not_configured'
      }
      const pendingAnswers = new Set(pending.map((entry) => entry.item))
      const everyAnswerNeedsFeedback = analysis.answers.every((item) => pendingAnswers.has(item))
      const batchSummaryContext = everyAnswerNeedsFeedback
        ? {
            interview_id: String(interviewId),
            interview_role: analysis.interview_context?.role || null,
          }
        : summaryInput(analysis, interviewId)
      const {
        batches: plannedBatches,
        includeSummary: canCombineSummary,
      } = feedbackBatches(pending, batchSummaryContext)
      const supportsBatchRequests = typeof gemini.generateQuestionFeedbackBatch === 'function'
      const batches = supportsBatchRequests
        ? plannedBatches
        : plannedBatches.flatMap((batch) => batch.map((entry) => [entry]))
      const includeSummary = supportsBatchRequests && canCombineSummary
      for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
        const batch = batches[batchIndex]
        if (abortReason) {
          for (const entry of batch) {
            entry.item.gemini_feedback_status = entry.item.gemini_feedback ? 'stale' : 'unavailable'
            entry.item.gemini_feedback_reason = abortReason
          }
          await persist(userId, interviewId, report, analysis)
          continue
        }

        try {
          let generated
          if (typeof gemini.generateQuestionFeedbackBatch === 'function') {
            generated = await gemini.generateQuestionFeedbackBatch(
              batch.map((entry) => entry.input),
              {
                includeSummary: includeSummary && batchIndex === 0,
                summaryContext: batchSummaryContext,
              },
            )
          } else {
            const questionFeedback = []
            for (const entry of batch) {
              questionFeedback.push({
                questionId: entry.identity.questionId,
                feedback: await gemini.generateQuestionFeedback(entry.input),
              })
            }
            generated = { questionFeedback, overallSummary: null }
          }

          const generatedById = new Map(
            (generated?.questionFeedback || []).map((entry) => [
              String(entry.questionId),
              entry.feedback,
            ]),
          )
          if (
            generatedById.size !== batch.length
            || batch.some((entry) => !generatedById.has(entry.identity.questionId))
          ) {
            throw Object.assign(new Error('Incomplete Gemini feedback batch'), {
              reason: 'gemini_invalid_response',
            })
          }
          for (const entry of batch) {
            entry.item.gemini_feedback = {
              ...generatedById.get(entry.identity.questionId),
              analysis_identity: entry.identity,
              context_source: entry.contextResult?.available
                ? entry.contextResult.contextSource
                : reportContextSource(entry.item),
              context_status: entry.contextResult?.contextStatus || 'unavailable',
              reliable_context_used: Boolean(
                entry.contextResult?.available
                && entry.contextResult.contextSource === 'approved_question_context',
              ),
            }
            entry.item.gemini_feedback_status = 'completed'
            entry.item.gemini_feedback_fingerprint = entry.answerFingerprint
            entry.item.gemini_feedback_prompt_version = QUESTION_FEEDBACK_PROMPT_VERSION
            entry.item.gemini_feedback_reason = null
          }
          if (includeSummary && batchIndex === 0) {
            combinedSummary = generated.overallSummary || null
          }
        } catch (error) {
          const reason = failureReason(error)
          logGeminiFailure(logger, error, gemini, interviewId)
          for (const entry of batch) {
            entry.item.gemini_feedback_status = entry.item.gemini_feedback ? 'stale' : 'unavailable'
            entry.item.gemini_feedback_reason = reason
          }
          if (
            reason === 'gemini_rate_limited'
            || TERMINAL_PROVIDER_FAILURES.has(reason)
          ) abortReason = reason
        }
        await persist(userId, interviewId, report, analysis)
      }

      const currentSummaryInput = summaryInput(analysis, interviewId)
      const summaryFingerprint = fingerprint({
        version: FEEDBACK_FINGERPRINT_VERSION,
        promptVersion: OVERALL_SUMMARY_PROMPT_VERSION,
        model: gemini.model || null,
        input: currentSummaryInput,
      })
      const summaryNeedsGeneration = force
        || analysis.gemini_overall_summary_status !== 'completed'
        || analysis.gemini_overall_summary_fingerprint !== summaryFingerprint

      if (abortReason) {
        analysis.gemini_overall_summary_status = analysis.gemini_overall_summary
          ? 'stale'
          : 'unavailable'
        analysis.gemini_overall_summary_reason = abortReason
      } else if (summaryNeedsGeneration) {
        analysis.gemini_overall_summary_status = analysis.gemini_overall_summary
          ? 'processing'
          : 'pending'
        await persist(userId, interviewId, report, analysis)
        try {
          let summary
          if (combinedSummary && typeof gemini.validateOverallSummary === 'function') {
            summary = gemini.validateOverallSummary(currentSummaryInput, combinedSummary)
          } else if (gemini.isConfigured()) {
            summary = await gemini.generateOverallSummary(currentSummaryInput)
          } else {
            throw Object.assign(new Error('Gemini is not configured'), {
              reason: 'gemini_not_configured',
            })
          }
          analysis.gemini_overall_summary = summary
          analysis.gemini_overall_summary_status = 'completed'
          analysis.gemini_overall_summary_fingerprint = summaryFingerprint
          analysis.gemini_overall_summary_prompt_version = OVERALL_SUMMARY_PROMPT_VERSION
          analysis.gemini_overall_summary_reason = null
        } catch (error) {
          const reason = failureReason(error)
          logGeminiFailure(logger, error, gemini, interviewId)
          analysis.gemini_overall_summary_status = analysis.gemini_overall_summary
            ? 'stale'
            : 'unavailable'
          analysis.gemini_overall_summary_reason = reason
        }
      }
      await persist(userId, interviewId, report, analysis)

      analysis.gemini_feedback_status = summarizeStatus(analysis)
      analysis.gemini_feedback_completed_at = new Date()
      analysis.gemini_feedback_reason = abortReason
      await persist(userId, interviewId, report, analysis)
      return {
        status: analysis.gemini_feedback_status,
        answerCount: analysis.answers.length,
      }
    } catch (error) {
      const reason = failureReason(error)
      logGeminiFailure(logger, error, gemini, interviewId)
      if (!report || !analysis) return { status: 'failed', reason: 'gemini_job_failed' }
      for (const item of analysis.answers || []) {
        if (['pending', 'processing'].includes(item.gemini_feedback_status)) {
          item.gemini_feedback_status = item.gemini_feedback ? 'stale' : 'unavailable'
          item.gemini_feedback_reason = reason
        }
      }
      if (['pending', 'processing'].includes(analysis.gemini_overall_summary_status)) {
        analysis.gemini_overall_summary_status = analysis.gemini_overall_summary
          ? 'stale'
          : 'failed'
        analysis.gemini_overall_summary_reason = reason
      }
      analysis.gemini_feedback_reason = reason
      analysis.gemini_feedback_status = summarizeStatus(analysis)
      if (analysis.gemini_feedback_status === 'unavailable') {
        analysis.gemini_feedback_status = 'failed'
      }
      analysis.gemini_feedback_completed_at = new Date()
      try {
        await persist(userId, interviewId, report, analysis)
      } catch (persistError) {
        logger.error('Could not persist failed Gemini feedback job', {
          interviewId: String(interviewId),
        })
      }
      return {
        status: analysis.gemini_feedback_status,
        reason,
        answerCount: analysis.answers.length,
      }
    }
  }

  function queueInterviewFeedback(userId, interviewId, options = {}) {
    scheduler(() => processInterviewFeedback(userId, interviewId, options).catch(() => {
        logger.warn('Gemini interview feedback job failed', {
          interviewId: String(interviewId),
          message: 'Unexpected job failure; saved feedback was preserved.',
        })
      }))
    return { status: 'pending' }
  }

  return {
    processInterviewFeedback,
    queueInterviewFeedback,
  }
}

const interviewFeedbackService = createInterviewFeedbackService()

module.exports = {
  createInterviewFeedbackService,
  fingerprint,
  interviewFeedbackService,
  legacyAnswerId,
  summaryInput,
}
