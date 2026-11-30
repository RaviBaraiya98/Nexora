const mongoose = require('mongoose')
const { z } = require('zod')
const Company = require('../models/company')
const Role = require('../models/role')
const Question = require('../models/question')
const Interview = require('../models/interview')
const Blueprint = require('../models/interview-blueprint')
const InterviewQuestion = require('../models/interview-question')
const Answer = require('../models/answer')
const { analyzeAnswer } = require('./ai-analysis-service')
const {
  loadQuestionKnowledgeRecords,
  prepareQuestionContext,
  prepareQuestionContexts,
} = require('./question-context-service')
const {
  createReport,
  findReportByInterview,
  listReports,
} = require('../repositories/report-repository')
const { interviewFeedbackService } = require('./interview-feedback-service')

const buildSchema = z.object({ company: z.string().trim().min(2).max(160), role: z.string().trim().min(2).max(160), jobDescription: z.string().trim().max(20000).optional().default(''), difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'), durationMinutes: z.coerce.number().int().refine((value) => [15, 30, 45].includes(value)), questionCount: z.coerce.number().int().refine((value) => [10, 15, 20].includes(value)) })

function requireDatabase() { if (mongoose.connection.readyState !== 1) { const error = new Error('MongoDB is required for interview sessions'); error.statusCode = 503; throw error } }
function tokens(value) { return String(value || '').toLowerCase().split(/[^a-z0-9+#.]+/).filter((token) => token.length > 2) }
function normalizeQuestionText(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() }
function questionIdentity(question) { return question.knowledgeDatasetId ? `knowledge:${question.knowledgeDatasetId}` : String(question._id) }
function questionSnapshot(question) {
  const snapshot = {
    questionId: questionIdentity(question),
    text: question.question,
    skill: question.skillId || null,
    topic: question.topicId || null,
    difficulty: question.difficulty || null,
    type: question.type || 'technical',
  }
  if (question.knowledgeDatasetId) snapshot.knowledgeDatasetId = question.knowledgeDatasetId
  return snapshot
}
function optionalText(value) { return typeof value === 'string' && value.trim() ? value.trim() : null }
function model2ContextFromDataset(context) {
  if (
    !context
    || !['domain', 'topic', 'questionIntent', 'referenceAnswer'].every(
      (field) => typeof context[field] === 'string' && context[field].trim(),
    )
    || !Array.isArray(context.expectedConcepts)
    || !context.expectedConcepts.length
    || context.expectedConcepts.some((concept) => typeof concept !== 'string' || !concept.trim())
  ) return null
  return {
    domain: context.domain,
    topic: context.topic,
    question_intent: context.questionIntent,
    reference_answer: context.referenceAnswer,
    expected_concepts: context.expectedConcepts.join(' | '),
  }
}

async function resolveContext(input) {
  const company = await Company.findOne({ name: new RegExp(`^${input.company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).lean()
  const role = await Role.findOne({ name: new RegExp(`^${input.role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).lean()
  return { company, role }
}

async function buildInterview(userId, rawInput) {
  requireDatabase()
  const input = buildSchema.parse(rawInput)
  const { company, role } = await resolveContext(input)
  const [allQuestions, knowledgeRecords] = await Promise.all([
    Question.find({}).lean(),
    loadQuestionKnowledgeRecords().catch((error) => {
      console.warn(
        'Question knowledge dataset unavailable; selecting from the existing question bank:',
        error.message,
      )
      return []
    }),
  ])
  const knowledgeQuestions = knowledgeRecords.map((record) => ({
    _id: `knowledge:${record.questionId}`,
    knowledgeDatasetId: record.questionId,
    question: record.question,
    type: 'technical',
    difficulty: record.difficulty,
    skillId: record.domain,
    topicId: record.topic,
    source: { type: 'question_knowledge', record_id: record.questionId },
    evaluationContext: {
      domain: record.domain,
      topic: record.topic,
      questionIntent: record.questionIntent,
      referenceAnswer: record.referenceAnswer,
      expectedConcepts: [...record.expectedConcepts],
    },
  }))
  const searchTokens = new Set([...tokens(input.role), ...tokens(input.jobDescription)])
  const ranked = [...allQuestions, ...knowledgeQuestions].map((question) => {
    const textTokens = tokens(`${question.question} ${question.topicId || ''} ${question.skillId || ''}`)
    const relevance = textTokens.filter((token) => searchTokens.has(token)).length
    return { question, relevance }
  }).sort((a, b) => (
    b.relevance - a.relevance
    || Number(Boolean(b.question.knowledgeDatasetId)) - Number(Boolean(a.question.knowledgeDatasetId))
    || questionIdentity(a.question).localeCompare(questionIdentity(b.question))
  ))
  const selected = []
  const seenQuestionIds = new Set()
  const seenQuestionTexts = new Set()
  for (const item of ranked) {
    const questionId = questionIdentity(item.question)
    const normalizedText = normalizeQuestionText(item.question.question)
    if (seenQuestionIds.has(questionId) || !normalizedText || seenQuestionTexts.has(normalizedText)) continue
    const questionDifficulty = String(item.question.difficulty || '').toLowerCase()
    const matchesKnowledgeDifficulty = item.question.knowledgeDatasetId
      && questionDifficulty === 'intermediate'
      && input.difficulty === 'medium'
    if (questionDifficulty && questionDifficulty !== input.difficulty && !matchesKnowledgeDifficulty) continue
    selected.push(item.question)
    seenQuestionIds.add(questionId)
    seenQuestionTexts.add(normalizedText)
    if (selected.length >= input.questionCount) break
  }
  if (!selected.length) { const error = new Error('No questions are available for this interview configuration'); error.statusCode = 422; throw error }

  const sectionCounts = new Map()
  selected.forEach((question) => { const section = question.topicId || question.skillId || 'General technical'; sectionCounts.set(section, (sectionCounts.get(section) || 0) + 1) })
  const sections = [...sectionCounts.entries()].map(([name, questionCount]) => ({ name, questionCount }))
  const blueprint = await Blueprint.create({ companyId: company?._id?.toString(), roleId: role?._id?.toString(), companyNameSnapshot: input.company, roleNameSnapshot: input.role, jobDescription: input.jobDescription, difficulty: input.difficulty, durationMinutes: input.durationMinutes, totalQuestions: selected.length, sections, generationSource: { type: company ? 'knowledge_base' : 'user_provided', confidence: company && role ? 'high' : 'user_context' } })
  const interview = await Interview.create({ studentId: userId, companyId: company?._id?.toString(), roleId: role?._id?.toString(), companySnapshot: { name: input.company }, roleSnapshot: { name: input.role }, jobDescription: input.jobDescription, blueprintId: blueprint._id.toString(), difficulty: input.difficulty, status: 'ready', totalQuestions: selected.length, answeredQuestions: 0, currentQuestionIndex: 0, analysisStatus: 'not_started' })
  await InterviewQuestion.insertMany(selected.map((question, index) => ({
    interviewId: interview._id.toString(),
    questionId: questionIdentity(question),
    order: index,
    section: question.topicId || question.skillId || 'General technical',
    skillId: question.skillId || null,
    topicId: question.topicId || null,
    questionSnapshot: { ...questionSnapshot(question), normalizedText: normalizeQuestionText(question.question) },
    ...(question.knowledgeDatasetId ? { evaluationContext: question.evaluationContext } : {}),
    status: 'pending',
  })))
  return getSession(interview._id.toString(), userId)
}

async function startInterview(id, userId) {
  requireDatabase()
  const interview = await Interview.findOne({ _id: id, studentId: userId })
  if (!interview) return null
  if (interview.status === 'completed') return getSession(id, userId)
  if (!interview.startedAt) interview.startedAt = new Date()
  interview.status = 'in_progress'
  const current = await InterviewQuestion.findOne({ interviewId: id, order: interview.currentQuestionIndex })
  if (current && !current.startedAt) { current.startedAt = new Date(); current.status = 'active'; await current.save() }
  await interview.save()
  const session = await getSession(id, userId)
  const contextInputs = session.questions.filter(
    (question) => !question.questionSnapshot?.knowledgeDatasetId,
  ).map((question) => ({
    questionId: String(question.questionId || ''),
    questionText: question.questionSnapshot?.text || '',
    metadata: {
      topic: question.topicId || null,
      skill: question.skillId || null,
    },
  }))
  setImmediate(() => {
    prepareQuestionContexts(contextInputs).catch(() => {
      console.warn('Question context prewarming failed')
    })
  })
  return session
}

async function getSession(id, userId) {
  requireDatabase()
  const interview = await Interview.findOne({ _id: id, studentId: userId }).lean()
  if (!interview) return null
  const questions = await InterviewQuestion.find({ interviewId: id }).sort({ order: 1 }).lean()
  const answers = await Answer.find({ interviewId: id, studentId: userId }).lean()
  const answerByQuestion = new Map(answers.map((answer) => [answer.interviewQuestionId, answer]))
  return {
    interview,
    questions: questions.map((question) => {
      const publicQuestion = { ...question }
      delete publicQuestion.evaluationContext
      return {
        ...publicQuestion,
        answer: answerByQuestion.get(question._id.toString()) || null,
      }
    }),
  }
}

async function listInterviews(userId, page = 1, limit = 20) {
  requireDatabase()
  const skip = (page - 1) * limit
  const [interviews, total] = await Promise.all([Interview.find({ studentId: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Interview.countDocuments({ studentId: userId })])
  return { interviews, page, limit, total, pages: Math.ceil(total / limit) }
}


async function submitAnswer(id, interviewQuestionId, userId, input) {
  requireDatabase()

  const interview = await Interview.findOne({
    _id: id,
    studentId: userId,
  })

  if (!interview) return null

  if (interview.status !== 'in_progress') {
    const error = new Error('Interview is not accepting answers')
    error.statusCode = 409
    throw error
  }

  const questionLookup = InterviewQuestion.findOne({
    _id: interviewQuestionId,
    interviewId: id,
  })
  const question = await (
    typeof questionLookup?.select === 'function'
      ? questionLookup.select('+evaluationContext')
      : questionLookup
  )

  if (!question) {
    const error = new Error('Interview question not found')
    error.statusCode = 404
    throw error
  }

  const submittedQuestionId = input?.question_id ?? input?.questionId
  if (
    submittedQuestionId !== undefined
    && String(submittedQuestionId) !== String(question.questionId)
  ) {
    const error = new Error('Submitted question identity does not match the interview question')
    error.statusCode = 409
    throw error
  }

  const text = z.string().trim().min(1).max(20000).parse(
    input?.answer?.text ?? input?.text ?? ''
  )

  const submittedAt = new Date()
  const startedAt = question.startedAt || submittedAt
  const durationSeconds = Math.max(
    0,
    Math.round((submittedAt.getTime() - startedAt.getTime()) / 1000)
  )

  // Save the answer first. AI failure must not lose the student's answer.
  const answer = await Answer.findOneAndUpdate(
    { interviewQuestionId, studentId: userId },
    {
      interviewId: id,
      questionId: question.questionId,
      studentId: userId,
      questionSnapshot: {
        ...question.questionSnapshot,
        questionId: question.questionId,
      },
      answer: { type: 'text', text },
      timing: { startedAt, submittedAt, durationSeconds },
      status: 'submitted',
    },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true,
    }
  )

  let contextPreparation
  if (question.questionSnapshot?.knowledgeDatasetId) {
    const context = model2ContextFromDataset(question.evaluationContext)
    contextPreparation = context
      ? {
          available: true,
          context,
          contextSource: 'exact_question_knowledge',
          contextStatus: 'dataset_unreviewed',
        }
      : {
          available: false,
          reason: 'reference_context_unavailable',
        }
  } else {
    contextPreparation = {
      available: false,
      reason: 'context_lookup_failed',
    }
    try {
      contextPreparation = await prepareQuestionContext({
        questionId: question.questionId,
        questionText: question.questionSnapshot?.text || '',
        metadata: {
          topic: question.topicId || null,
          skill: question.skillId || null,
        },
      })
    } catch {
      console.warn('Question context preparation failed')
      contextPreparation = {
        available: false,
        reason: 'context_lookup_failed',
      }
    }
  }

  // Analyze this answer using the existing Python AI service.
  let analysis = null

  try {
    analysis = await analyzeAnswer({
      company: interview.companySnapshot?.name || 'Unknown company',
      role: interview.roleSnapshot?.name || 'Unknown role',
      question: question.questionSnapshot?.text || '',
      answer: text,
      questionId: question.questionId,
      questionContext: contextPreparation.available
        ? contextPreparation.context
        : null,
      questionContextSource: contextPreparation.contextSource,
      questionContextStatus: contextPreparation.contextStatus,
      questionContextReason: contextPreparation.available
        ? null
        : contextPreparation.reason,
    })

    answer.analysis = {
      ...analysis,
      question_context_source: contextPreparation.available
        ? contextPreparation.contextSource
        : analysis.model2_evaluation?.context_source || null,
      question_context_status: contextPreparation.available
        ? contextPreparation.contextStatus
        : analysis.model2_evaluation?.context_status || null,
      question_context_reason: contextPreparation.available
        ? null
        : contextPreparation.reason || analysis.model2_evaluation?.reason || null,
    }
    await answer.save()
  } catch (error) {
    console.warn(
      'AI analysis unavailable; answer was saved:',
      error.message
    )
  }

  question.status = 'answered'
  question.submittedAt = submittedAt
  question.answerId = answer._id.toString()
  await question.save()

  const answeredQuestions = await Answer.countDocuments({
    interviewId: id,
    studentId: userId,
  })

  interview.answeredQuestions = answeredQuestions

  const allQuestions = await InterviewQuestion.countDocuments({
    interviewId: id,
  })

  if (answeredQuestions >= allQuestions) {
    interview.status = 'completed'
    interview.completedAt = submittedAt
    interview.durationSeconds = Math.max(
      0,
      Math.round((submittedAt - interview.startedAt) / 1000)
    )
    interview.currentQuestionIndex = allQuestions
    interview.analysisStatus = 'processing'

    await interview.save()

    // Build a report from the answers that were successfully analyzed.
    try {
      const [answers, interviewQuestions] = await Promise.all([
        Answer.find({
          interviewId: id,
          studentId: userId,
        }).lean(),
        InterviewQuestion.find({ interviewId: id }).sort({ order: 1 }).lean(),
      ])
      const questionOrder = new Map(
        interviewQuestions.map((item, index) => [
          String(item._id),
          Number.isFinite(Number(item.order)) ? Number(item.order) : index,
        ]),
      )
      const orderedAnswers = [...answers].sort((left, right) => (
        (questionOrder.get(String(left.interviewQuestionId)) ?? Number.MAX_SAFE_INTEGER)
        - (questionOrder.get(String(right.interviewQuestionId)) ?? Number.MAX_SAFE_INTEGER)
      ))

      const analyzedAnswers = orderedAnswers.filter(
        (item) => item.analysis && typeof item.analysis === 'object'
      )

      if (answers.length > 0) {
        const metrics = [
          'technical_relevance',
          'concept_coverage',
          'answer_structure',
          'communication',
        ]

        const averages = {}

        for (const metric of metrics) {
          const values = analyzedAnswers
            .map((item) => Number(item.analysis[metric]))
            .filter(Number.isFinite)

          if (values.length > 0) {
            averages[metric] = Math.round(
              values.reduce((sum, value) => sum + value, 0) /
                values.length
            )
          }
        }

        const collect = (key) => [
          ...new Set(
            analyzedAnswers.flatMap((item) =>
              Array.isArray(item.analysis[key])
                ? item.analysis[key].filter(
                    (value) => typeof value === 'string'
                  )
                : []
            )
          ),
        ]

        const existingReports = await listReports(userId)
        const alreadyExists = existingReports.some(
          (report) => String(report.interviewId) === String(id)
        )

        if (!alreadyExists) {
          await createReport({
            userId,
            interviewId: String(id),
            analysis: {
              interview_context: {
                company: interview.companySnapshot?.name || null,
                role: interview.roleSnapshot?.name || null,
              },
              ...averages,
              analyzedAnswers: analyzedAnswers.length,
              totalAnswers: answers.length,
              status:
                analyzedAnswers.length === answers.length
                  ? 'completed'
                  : 'partial',
              detected: collect('detected'),
              missing: collect('missing'),
              strengths: collect('strengths'),
              weaknesses: collect('weaknesses'),
              recommendations: collect('recommendations'),
              gemini_feedback_status: 'pending',
              gemini_overall_summary_status: 'pending',
              answers: orderedAnswers.map((item, index) => ({
                answerId: String(item._id),
                interviewQuestionId: String(item.interviewQuestionId || ''),
                questionId: item.questionId || item.questionSnapshot?.questionId || null,
                questionNumber: (questionOrder.get(String(item.interviewQuestionId)) ?? index) + 1,
                question: item.questionSnapshot?.text || '',
                answer: item.answer?.text || '',
                analysis: item.analysis || null,
                context_source: item.analysis?.question_context_source
                  || item.analysis?.model2_evaluation?.context_source
                  || null,
                context_status: item.analysis?.question_context_status
                  || item.analysis?.model2_evaluation?.context_status
                  || null,
                context_reason: item.analysis?.question_context_reason
                  || item.analysis?.model2_evaluation?.reason
                  || null,
                gemini_feedback_status: 'pending',
                gemini_feedback: null,
              })),
            },
          })
        }

        interview.analysisStatus = analyzedAnswers.length > 0 ? 'completed' : 'failed'
        const report = await findReportByInterview(userId, String(id))
        if (report?.analysis?.gemini_feedback_status !== 'completed') {
          interviewFeedbackService.queueInterviewFeedback(userId, String(id))
        }
      } else {
        interview.analysisStatus = 'failed'
      }
    } catch (error) {
      console.warn('Could not generate interview report:', error.message)
      interview.analysisStatus = 'failed'
    }

    await interview.save()
  } else {
    const next = await InterviewQuestion.findOne({
      interviewId: id,
      order: { $gt: question.order },
      status: { $ne: 'answered' },
    }).sort({ order: 1 })

    if (next) {
      next.status = 'active'
      next.startedAt = next.startedAt || submittedAt
      await next.save()
      interview.currentQuestionIndex = next.order
    }

    await interview.save()
  }

  return getSession(id, userId)
}


module.exports = { buildInterview, getSession, listInterviews, startInterview, submitAnswer }
