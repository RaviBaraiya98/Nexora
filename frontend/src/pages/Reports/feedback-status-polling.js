const ACTIVE_STATUSES = new Set(['pending', 'processing'])
const NON_RETRYABLE_HTTP_STATUSES = new Set([401, 403, 404])

export function canRegenerateGeminiFeedback(status) {
  return status === 'completed'
}

export function mergeGeminiFeedbackState(reports, state) {
  return reports.map((report) => {
    if (String(report.interviewId) !== String(state.interviewId)) return report
    const analysis = report.analysis || {}
    const statusAnswers = state.answers || []
    const byAnswerId = new Map(statusAnswers
      .filter((item) => item.answerId)
      .map((item) => [String(item.answerId), item]))
    const byInterviewQuestionId = new Map(statusAnswers
      .filter((item) => item.interviewQuestionId)
      .map((item) => [String(item.interviewQuestionId), item]))
    const answers = (analysis.answers || []).map((answer, index) => {
      const feedbackState = byAnswerId.get(String(answer.answerId || ''))
        || byInterviewQuestionId.get(String(answer.interviewQuestionId || ''))
        || statusAnswers[index]
      if (!feedbackState) return answer
      return {
        ...answer,
        gemini_feedback: feedbackState.feedback,
        gemini_feedback_status: feedbackState.status,
        gemini_feedback_reason: feedbackState.reason,
        gemini_feedback_fingerprint: feedbackState.fingerprint,
        gemini_feedback_prompt_version: feedbackState.promptVersion,
      }
    })
    return {
      ...report,
      analysis: {
        ...analysis,
        gemini_feedback_status: state.status,
        gemini_feedback_reason: state.reason,
        gemini_feedback_started_at: state.startedAt,
        gemini_feedback_completed_at: state.completedAt,
        gemini_overall_summary: state.overallSummary?.value || null,
        gemini_overall_summary_status: state.overallSummary?.status || 'pending',
        gemini_overall_summary_reason: state.overallSummary?.reason || null,
        gemini_overall_summary_fingerprint: state.overallSummary?.fingerprint || null,
        answers,
      },
    }
  })
}

export function startGeminiFeedbackPolling({
  interviewId,
  getStatus,
  onStatus,
  onTemporaryError,
  onTerminalError,
  pollIntervalMs = 4000,
  maximumDelayMs = 30000,
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  let active = true
  let timer = null
  let failures = 0

  async function refresh() {
    try {
      const state = await getStatus(interviewId)
      if (!active) return
      failures = 0
      onStatus(state)
      if (ACTIVE_STATUSES.has(state.status)) {
        timer = schedule(refresh, pollIntervalMs)
      }
    } catch (error) {
      if (!active) return
      if (NON_RETRYABLE_HTTP_STATUSES.has(error.status)) {
        onTerminalError(error)
        return
      }
      failures += 1
      onTemporaryError(error)
      const delay = Math.min(
        maximumDelayMs,
        pollIntervalMs * (2 ** Math.min(failures - 1, 3)),
      )
      timer = schedule(refresh, delay)
    }
  }

  const firstRequest = refresh()
  return {
    firstRequest,
    stop() {
      active = false
      if (timer !== null) cancel(timer)
    },
  }
}
