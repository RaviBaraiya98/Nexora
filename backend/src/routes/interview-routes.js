const router = require('express').Router()
const {
  answer,
  build,
  geminiFeedbackStatus,
  get,
  list,
  reports,
  regenerateGeminiFeedback,
  retryGeminiFeedback,
  start,
} = require('../controllers/interview-controller')
const { requireAuth } = require('../middleware/auth')

router.use(requireAuth)
router.post('/build', build)
router.post('/', build)
router.get('/', list)
router.get('/reports', reports)
router.get('/reports/:interviewId/gemini-feedback', geminiFeedbackStatus)
router.post('/reports/:interviewId/gemini-feedback/retry', retryGeminiFeedback)
router.post('/reports/:interviewId/gemini-feedback/regenerate', regenerateGeminiFeedback)
router.post('/:id/start', start)
router.post('/:id/questions/:questionId/answer', answer)
router.get('/:id', get)

module.exports = router
