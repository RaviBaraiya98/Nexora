const Report = require('../models/report')
const { createRecord, findMany, findOne } = require('../utils/memory-store')

const GEMINI_FEEDBACK_STALE_AFTER_MS = 10 * 60 * 1000

async function createReport(data) {
  if (Report.db?.readyState === 1) return Report.create(data)
  return createRecord('reports', data)
}

async function listReports(userId) {
  if (Report.db?.readyState === 1) return Report.find({ userId }).sort({ createdAt: -1 })
  return findMany('reports', (item) => item.userId === userId)
}

async function findReportByInterview(userId, interviewId) {
  if (Report.db?.readyState === 1) {
    return Report.findOne({ userId, interviewId }).lean()
  }
  return findOne(
    'reports',
    (item) => item.userId === userId && item.interviewId === interviewId,
  )
}

async function findGeminiFeedbackState(userId, interviewId) {
  if (Report.db?.readyState === 1) {
    return Report.findOne({ userId, interviewId })
      .select({
        interviewId: 1,
        'analysis.gemini_feedback_status': 1,
        'analysis.gemini_feedback_reason': 1,
        'analysis.gemini_feedback_started_at': 1,
        'analysis.gemini_feedback_completed_at': 1,
        'analysis.gemini_overall_summary': 1,
        'analysis.gemini_overall_summary_status': 1,
        'analysis.gemini_overall_summary_reason': 1,
        'analysis.gemini_overall_summary_fingerprint': 1,
        'analysis.answers.answerId': 1,
        'analysis.answers.interviewQuestionId': 1,
        'analysis.answers.questionId': 1,
        'analysis.answers.questionNumber': 1,
        'analysis.answers.gemini_feedback': 1,
        'analysis.answers.gemini_feedback_status': 1,
        'analysis.answers.gemini_feedback_reason': 1,
        'analysis.answers.gemini_feedback_fingerprint': 1,
        'analysis.answers.gemini_feedback_prompt_version': 1,
      })
      .lean()
  }
  return findOne(
    'reports',
    (item) => item.userId === userId && item.interviewId === interviewId,
  )
}

async function claimGeminiFeedback(
  userId,
  interviewId,
  { force = false, staleAfterMs = GEMINI_FEEDBACK_STALE_AFTER_MS } = {},
) {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - staleAfterMs)
  if (Report.db?.readyState === 1) {
    return Report.findOneAndUpdate(
      {
        userId,
        interviewId,
        $or: [
          {
            'analysis.gemini_feedback_status': force
              ? { $ne: 'processing' }
              : { $nin: ['processing', 'completed'] },
          },
          {
            'analysis.gemini_feedback_status': 'processing',
            $or: [
              { 'analysis.gemini_feedback_started_at': { $lt: staleBefore } },
              { 'analysis.gemini_feedback_started_at': { $exists: false } },
            ],
          },
        ],
      },
      {
        $set: {
          'analysis.gemini_feedback_status': 'processing',
          'analysis.gemini_feedback_started_at': now,
        },
      },
      { new: true },
    ).lean()
  }

  const report = findOne(
    'reports',
    (item) => item.userId === userId && item.interviewId === interviewId,
  )
  if (!report) return null
  const currentStatus = report.analysis?.gemini_feedback_status
  const startedAt = report.analysis?.gemini_feedback_started_at
  const startedAtTime = startedAt ? new Date(startedAt).getTime() : null
  const staleProcessing = currentStatus === 'processing'
    && (!Number.isFinite(startedAtTime) || startedAtTime < staleBefore.getTime())
  if (
    (!force && currentStatus === 'completed')
    || (currentStatus === 'processing' && !staleProcessing)
  ) return null
  report.analysis.gemini_feedback_status = 'processing'
  report.analysis.gemini_feedback_started_at = now
  report.updatedAt = now
  return report
}

async function updateReportAnalysis(userId, interviewId, analysis) {
  if (Report.db?.readyState === 1) {
    const result = await Report.updateOne(
      { userId, interviewId },
      { $set: { analysis } },
    )
    return result.matchedCount > 0
  }
  const report = findOne(
    'reports',
    (item) => item.userId === userId && item.interviewId === interviewId,
  )
  if (!report) return false
  report.analysis = analysis
  report.updatedAt = new Date()
  return true
}

module.exports = {
  claimGeminiFeedback,
  createReport,
  GEMINI_FEEDBACK_STALE_AFTER_MS,
  findGeminiFeedbackState,
  findReportByInterview,
  listReports,
  updateReportAnalysis,
}
