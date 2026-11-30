const assert = require('node:assert/strict')
const express = require('express')
const { test } = require('node:test')
const reportRepository = require('../src/repositories/report-repository')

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

test('feedback status controller returns only feedback state for the authenticated owner', async () => {
  const controllerPath = require.resolve('../src/controllers/interview-controller')
  const previousController = require.cache[controllerPath]
  const restores = []
  let lookup
  let responseBody
  let responseStatus = 200
  try {
    restores.push(installModuleStub('../src/repositories/report-repository', {
      findGeminiFeedbackState: async (userId, interviewId) => {
        lookup = { userId, interviewId }
        return {
          interviewId,
          analysis: {
            gemini_feedback_status: 'partial',
            gemini_feedback_reason: null,
            gemini_feedback_started_at: new Date(),
            gemini_overall_summary_status: 'completed',
            gemini_overall_summary: { overall_performance: 'Saved summary.' },
            answers: [{
              answerId: 'answer-1',
              interviewQuestionId: 'interview-question-1',
              questionId: 'question-1',
              questionNumber: 1,
              gemini_feedback_status: 'completed',
              gemini_feedback: { overall_assessment: 'Saved feedback.' },
            }],
          },
        }
      },
      findReportByInterview: async () => null,
      listReports: async () => [],
    }))
    restores.push(installModuleStub('../src/services/interview-engine', {
      buildInterview() {},
      getSession() {},
      listInterviews() {},
      startInterview() {},
      submitAnswer() {},
    }))
    restores.push(installModuleStub('../src/services/interview-feedback-service', {
      interviewFeedbackService: { queueInterviewFeedback() {} },
    }))
    delete require.cache[controllerPath]
    const { geminiFeedbackStatus } = require('../src/controllers/interview-controller')
    await geminiFeedbackStatus({
      user: { sub: 'owner-1' },
      params: { interviewId: 'interview-1' },
    }, {
      status(code) {
        responseStatus = code
        return this
      },
      json(body) {
        responseBody = body
        return this
      },
    })
  } finally {
    delete require.cache[controllerPath]
    if (previousController) require.cache[controllerPath] = previousController
    for (const restore of restores.reverse()) restore()
  }

  assert.deepEqual(lookup, { userId: 'owner-1', interviewId: 'interview-1' })
  assert.equal(responseStatus, 200)
  assert.equal(responseBody.status, 'partial')
  assert.equal(responseBody.overallSummary.value.overall_performance, 'Saved summary.')
  assert.equal(responseBody.answers[0].feedback.overall_assessment, 'Saved feedback.')
  assert.equal('answer' in responseBody.answers[0], false)
  assert.equal('apiKey' in responseBody, false)
})

test('feedback status route is authenticated and returns the registered route response', async () => {
  const jwtPath = require.resolve('../src/utils/jwt')
  const authPath = require.resolve('../src/middleware/auth')
  const routePath = require.resolve('../src/routes/interview-routes')
  const previousAuth = require.cache[authPath]
  const previousRoute = require.cache[routePath]
  const interviewId = `authenticated-status-${Date.now()}`
  await reportRepository.createReport({
    userId: 'status-route-owner',
    interviewId,
    analysis: {
      gemini_feedback_status: 'processing',
      gemini_feedback_started_at: new Date(),
      gemini_overall_summary_status: 'pending',
      answers: [{
        answerId: 'route-answer',
        question: 'Private question',
        answer: 'Private answer',
        gemini_feedback_status: 'processing',
      }],
    },
  })
  const restoreJwt = installModuleStub('../src/utils/jwt', {
    verifyAccessToken(token) {
      if (token !== 'test-owner-token' && token !== 'test-other-token') {
        throw new Error('Invalid test token')
      }
      return { sub: token === 'test-owner-token' ? 'status-route-owner' : 'other-owner' }
    },
  })
  delete require.cache[authPath]
  delete require.cache[routePath]
  const app = express()
  let server
  try {
    app.use('/api/interviews', require('../src/routes/interview-routes'))
    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    const url = `http://127.0.0.1:${server.address().port}/api/interviews/reports/${interviewId}/gemini-feedback`
    const unauthenticated = await fetch(url, { headers: { connection: 'close' } })
    assert.equal(unauthenticated.status, 401)

    const authorized = await fetch(url, {
      headers: { authorization: 'Bearer test-owner-token', connection: 'close' },
    })
    assert.equal(authorized.status, 200)
    const status = await authorized.json()
    assert.equal(status.interviewId, interviewId)
    assert.equal(status.status, 'processing')
    assert.equal('answer' in status.answers[0], false)

    await reportRepository.updateReportAnalysis('status-route-owner', interviewId, {
      gemini_feedback_status: 'processing',
      gemini_feedback_started_at: new Date(Date.now() - 11 * 60 * 1000),
      gemini_overall_summary_status: 'processing',
      answers: [{
        answerId: 'route-answer',
        question: 'Private question',
        answer: 'Private answer',
        gemini_feedback_status: 'processing',
      }],
    })
    const stale = await fetch(url, {
      headers: { authorization: 'Bearer test-owner-token', connection: 'close' },
    })
    const staleState = await stale.json()
    assert.equal(staleState.status, 'failed')
    assert.equal(staleState.reason, 'gemini_job_stale')
    assert.equal(staleState.overallSummary.status, 'failed')
    assert.equal(staleState.answers[0].status, 'failed')

    const otherOwner = await fetch(url, {
      headers: { authorization: 'Bearer test-other-token', connection: 'close' },
    })
    assert.equal(otherOwner.status, 404)
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
    delete require.cache[routePath]
    delete require.cache[authPath]
    if (previousRoute) require.cache[routePath] = previousRoute
    if (previousAuth) require.cache[authPath] = previousAuth
    restoreJwt()
  }
})

test('feedback status repository only returns the matching user and interview', async () => {
  const interviewId = `feedback-status-${Date.now()}`
  await reportRepository.createReport({
    userId: 'status-owner',
    interviewId,
    analysis: {
      gemini_feedback_status: 'processing',
      gemini_overall_summary_status: 'pending',
      answers: [{
        answerId: 'status-answer',
        question: 'Private question text',
        answer: 'Private candidate answer',
        gemini_feedback_status: 'pending',
      }],
    },
  })

  const report = await reportRepository.findGeminiFeedbackState('status-owner', interviewId)
  const otherUserReport = await reportRepository.findGeminiFeedbackState('other-user', interviewId)
  assert.equal(report.analysis.gemini_feedback_status, 'processing')
  assert.equal(report.analysis.answers[0].answerId, 'status-answer')
  assert.equal(otherUserReport, null)
})
