import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canRegenerateGeminiFeedback,
  mergeGeminiFeedbackState,
  startGeminiFeedbackPolling,
} from '../src/pages/Reports/feedback-status-polling.js'

function fakeScheduler() {
  const timers = []
  const cancelled = []
  return {
    timers,
    cancelled,
    schedule(callback, delay) {
      timers.push({ callback, delay })
      return timers.length - 1
    },
    cancel(id) {
      cancelled.push(id)
    },
  }
}

test('regeneration is offered only after feedback completed, not after a rate limit', () => {
  assert.equal(canRegenerateGeminiFeedback('completed'), true)
  assert.equal(canRegenerateGeminiFeedback('partial'), false)
  assert.equal(canRegenerateGeminiFeedback('unavailable'), false)
  assert.equal(canRegenerateGeminiFeedback('failed'), false)
})

test('feedback status merge updates Gemini fields without replacing model evaluations', () => {
  const reports = [{
    interviewId: 'interview-1',
    analysis: {
      model1Average: 71,
      answers: [{
        answerId: 'answer-1',
        analysis: {
          predicted_answer_quality_score: 71,
          model2_evaluation: { status: 'available', scores: { overall_score: 62 } },
        },
        gemini_feedback_status: 'processing',
      }],
    },
  }, {
    interviewId: 'interview-2',
    analysis: { gemini_feedback_status: 'completed', answers: [] },
  }]

  const merged = mergeGeminiFeedbackState(reports, {
    interviewId: 'interview-1',
    status: 'completed',
    overallSummary: {
      status: 'completed',
      value: { overall_performance: 'Saved summary.' },
    },
    answers: [{
      answerId: 'answer-1',
      status: 'completed',
      feedback: { overall_assessment: 'Saved question feedback.' },
    }],
  })

  assert.equal(merged[0].analysis.gemini_feedback_status, 'completed')
  assert.equal(merged[0].analysis.gemini_overall_summary.overall_performance, 'Saved summary.')
  assert.equal(merged[0].analysis.answers[0].gemini_feedback.overall_assessment, 'Saved question feedback.')
  assert.equal(merged[0].analysis.answers[0].analysis.model2_evaluation.scores.overall_score, 62)
  assert.equal(merged[0].analysis.answers[0].analysis.predicted_answer_quality_score, 71)
  assert.equal(merged[1], reports[1])
})

test('polling refreshes until completion and stops after the terminal status', async () => {
  const scheduler = fakeScheduler()
  const statuses = []
  let calls = 0
  const poller = startGeminiFeedbackPolling({
    interviewId: 'interview-1',
    getStatus: async () => {
      calls += 1
      return { interviewId: 'interview-1', status: calls === 1 ? 'processing' : 'completed' }
    },
    onStatus: (status) => statuses.push(status.status),
    onTemporaryError() {},
    onTerminalError() {},
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  })

  await poller.firstRequest
  assert.equal(scheduler.timers[0].delay, 4000)
  await scheduler.timers[0].callback()
  assert.deepEqual(statuses, ['processing', 'completed'])
  assert.equal(scheduler.timers.length, 1)
  poller.stop()
})

test('temporary polling failures back off and then resume without failing the job', async () => {
  const scheduler = fakeScheduler()
  const temporaryErrors = []
  const statuses = []
  let calls = 0
  const poller = startGeminiFeedbackPolling({
    interviewId: 'interview-1',
    getStatus: async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('temporary'), { status: 503 })
      return { interviewId: 'interview-1', status: calls === 2 ? 'processing' : 'partial' }
    },
    onStatus: (status) => statuses.push(status.status),
    onTemporaryError: (error) => temporaryErrors.push(error.status),
    onTerminalError() {},
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  })

  await poller.firstRequest
  assert.deepEqual(temporaryErrors, [503])
  assert.equal(scheduler.timers[0].delay, 4000)
  await scheduler.timers[0].callback()
  assert.deepEqual(statuses, ['processing'])
  await scheduler.timers[1].callback()
  assert.deepEqual(statuses, ['processing', 'partial'])
  assert.equal(scheduler.timers.length, 2)
  poller.stop()
})

test('non-retryable status errors stop polling without marking feedback failed', async () => {
  const scheduler = fakeScheduler()
  const terminalErrors = []
  const poller = startGeminiFeedbackPolling({
    interviewId: 'interview-1',
    getStatus: async () => {
      throw Object.assign(new Error('not found'), { status: 404 })
    },
    onStatus() {},
    onTemporaryError() {},
    onTerminalError: (error) => terminalErrors.push(error.status),
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  })

  await poller.firstRequest
  assert.deepEqual(terminalErrors, [404])
  assert.equal(scheduler.timers.length, 0)
  poller.stop()
})
