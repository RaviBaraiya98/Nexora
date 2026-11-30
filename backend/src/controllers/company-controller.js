const {
  companyResearchService,
} = require('../services/company-research-service')

async function startResearch(req, res) {
  const research = await companyResearchService.startResearch(req.body)
  return res.status(research.status === 'researching' ? 202 : 200).json({ research })
}

async function getResearch(req, res) {
  const research = await companyResearchService.getResearch(
    req.params.companySlug,
    req.query.role,
  )
  return res.json({ research })
}

async function refreshResearch(req, res) {
  const research = await companyResearchService.startResearch(req.body, { force: true })
  return res.status(research.status === 'researching' ? 202 : 200).json({ research })
}

async function getProgress(req, res) {
  const progress = await companyResearchService.getProgress(
    req.user.sub,
    req.params.companySlug,
    req.query.role,
  )
  return res.json(progress)
}

async function saveProgress(req, res) {
  const progress = await companyResearchService.saveProgress(
    req.user.sub,
    req.params.companySlug,
    req.body?.role,
    req.body?.completedTaskIds,
  )
  return res.json(progress)
}

module.exports = {
  getProgress,
  getResearch,
  refreshResearch,
  saveProgress,
  startResearch,
}
