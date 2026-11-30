const router = require('express').Router()
const {
  getProgress,
  getResearch,
  refreshResearch,
  saveProgress,
  startResearch,
} = require('../controllers/company-controller')
const { requireAuth } = require('../middleware/auth')

router.use(requireAuth)
router.post('/research', startResearch)
router.get('/:companySlug/research', getResearch)
router.post('/:companySlug/research/refresh', refreshResearch)
router.get('/:companySlug/progress', getProgress)
router.put('/:companySlug/progress', saveProgress)

module.exports = router
