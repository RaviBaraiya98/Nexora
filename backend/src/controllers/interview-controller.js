const { z } = require('zod')
const {
  GEMINI_FEEDBACK_STALE_AFTER_MS,
  findGeminiFeedbackState,
  findReportByInterview,
  listReports,
} = require('../repositories/report-repository')
const { buildInterview, getSession, listInterviews, startInterview, submitAnswer } = require('../services/interview-engine')
const { interviewFeedbackService } = require('../services/interview-feedback-service')

async function build(req, res) { res.status(201).json(await buildInterview(req.user.sub, req.body)) }
async function start(req, res) { const session = await startInterview(req.params.id, req.user.sub); if (!session) return res.status(404).json({ error: 'Interview not found' }); res.json(session) }
async function list(req, res) { res.json(await listInterviews(req.user.sub, Number(req.query.page || 1), Math.min(Number(req.query.limit || 20), 50))) }
async function get(req, res) { const session = await getSession(req.params.id, req.user.sub); if (!session) return res.status(404).json({ error: 'Interview not found' }); res.json(session) }
async function answer(req, res) { const session = await submitAnswer(req.params.id, req.params.questionId, req.user.sub, req.body); if (!session) return res.status(404).json({ error: 'Interview not found' }); res.json(session) }
async function reports(req, res) { res.json({ reports: await listReports(req.user.sub) }) }
async function geminiFeedbackStatus(req, res) {
  const report = await findGeminiFeedbackState(req.user.sub, req.params.interviewId)
  if (!report) return res.status(404).json({ error: 'Interview report not found' })
  const analysis = report.analysis || {}
  const startedAt = analysis.gemini_feedback_started_at
    ? new Date(analysis.gemini_feedback_started_at).getTime()
    : null
  const staleProcessing = analysis.gemini_feedback_status === 'processing'
    && (!Number.isFinite(startedAt) || Date.now() - startedAt > GEMINI_FEEDBACK_STALE_AFTER_MS)
  const status = staleProcessing ? 'failed' : analysis.gemini_feedback_status || 'pending'
  return res.json({
    interviewId: report.interviewId,
    status,
    reason: staleProcessing ? 'gemini_job_stale' : analysis.gemini_feedback_reason || null,
    startedAt: analysis.gemini_feedback_started_at || null,
    completedAt: analysis.gemini_feedback_completed_at || null,
    overallSummary: {
      value: analysis.gemini_overall_summary || null,
      status: staleProcessing && analysis.gemini_overall_summary_status === 'processing'
        ? (analysis.gemini_overall_summary ? 'stale' : 'failed')
        : analysis.gemini_overall_summary_status || 'pending',
      reason: staleProcessing && analysis.gemini_overall_summary_status === 'processing'
        ? 'gemini_job_stale'
        : analysis.gemini_overall_summary_reason || null,
      fingerprint: analysis.gemini_overall_summary_fingerprint || null,
    },
    answers: (analysis.answers || []).map((item) => ({
      answerId: item.answerId || null,
      interviewQuestionId: item.interviewQuestionId || null,
      questionId: item.questionId || null,
      questionNumber: item.questionNumber || null,
      feedback: item.gemini_feedback || null,
      status: staleProcessing && item.gemini_feedback_status === 'processing'
        ? (item.gemini_feedback ? 'stale' : 'failed')
        : item.gemini_feedback_status || 'pending',
      reason: staleProcessing && item.gemini_feedback_status === 'processing'
        ? 'gemini_job_stale'
        : item.gemini_feedback_reason || null,
      fingerprint: item.gemini_feedback_fingerprint || null,
      promptVersion: item.gemini_feedback_prompt_version || null,
    })),
  })
}
async function retryGeminiFeedback(req, res) {
  const report = await findReportByInterview(req.user.sub, req.params.interviewId)
  if (!report) return res.status(404).json({ error: 'Interview report not found' })
  if (report.analysis?.gemini_feedback_status === 'completed') {
    return res.status(409).json({ error: 'Gemini feedback is already complete' })
  }
  interviewFeedbackService.queueInterviewFeedback(req.user.sub, req.params.interviewId)
  return res.status(202).json({ status: 'pending' })
}
async function regenerateGeminiFeedback(req, res) {
  const report = await findReportByInterview(req.user.sub, req.params.interviewId)
  if (!report) return res.status(404).json({ error: 'Interview report not found' })
  if (report.analysis?.gemini_feedback_status === 'processing') {
    return res.status(409).json({ error: 'Gemini feedback is already being generated' })
  }
  interviewFeedbackService.queueInterviewFeedback(
    req.user.sub,
    req.params.interviewId,
    { force: true },
  )
  return res.status(202).json({ status: 'pending' })
}

module.exports = {
  answer,
  build,
  get,
  list,
  reports,
  geminiFeedbackStatus,
  regenerateGeminiFeedback,
  retryGeminiFeedback,
  start,
}
