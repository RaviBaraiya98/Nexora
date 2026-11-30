const CompanyResearch = require('../models/company-research')
const CompanyPreparationProgress = require('../models/company-preparation-progress')
const CompanyResearchUsage = require('../models/company-research-usage')

function lean(query) {
  return typeof query?.lean === 'function' ? query.lean() : query
}

function createCompanyResearchRepository({
  researchModel = CompanyResearch,
  progressModel = CompanyPreparationProgress,
  usageModel = CompanyResearchUsage,
} = {}) {
  async function getResearch(companySlug, roleKey) {
    let query = researchModel.findOne({ companySlug, roleKey })
    return lean(query)
  }

  async function getLatestResearch(companySlug) {
    let query = researchModel.findOne({ companySlug })
    if (typeof query?.sort === 'function') query = query.sort({ updatedAt: -1 })
    return lean(query)
  }

  async function claimResearch({
    companySlug,
    companyName,
    role,
    roleKey,
    now,
    staleBefore,
  }) {
    const filter = {
      companySlug,
      roleKey,
      $or: [
        { status: { $ne: 'researching' } },
        { startedAt: { $lt: staleBefore } },
        { startedAt: { $exists: false } },
      ],
    }
    const fields = {
      companyName,
      role,
      status: 'researching',
      startedAt: now,
      errorReason: null,
    }
    const claimed = await lean(researchModel.findOneAndUpdate(
      filter,
      { $set: fields },
      { new: true, runValidators: true },
    ))
    if (claimed) return { claimed: true, record: claimed }

    try {
      const record = await researchModel.create({
        ...fields,
        companySlug,
        roleKey,
      })
      return { claimed: true, record }
    } catch (error) {
      if (error?.code !== 11000) throw error
      return { claimed: false, record: await getResearch(companySlug, roleKey) }
    }
  }

  async function updateResearch(companySlug, roleKey, updates) {
    return lean(researchModel.findOneAndUpdate(
      { companySlug, roleKey },
      { $set: updates },
      { new: true, runValidators: true },
    ))
  }

  async function getProgress(userId, companySlug, roleKey) {
    return lean(progressModel.findOne({ userId, companySlug, roleKey }))
  }

  async function saveProgress(userId, companySlug, roleKey, completedTaskIds) {
    return lean(progressModel.findOneAndUpdate(
      { userId, companySlug, roleKey },
      {
        $set: { completedTaskIds },
        $setOnInsert: { userId, companySlug, roleKey },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    ))
  }

  async function claimDailyUsage(day, limit) {
    try {
      const usage = await lean(usageModel.findOneAndUpdate(
        { day, groundedRequestCount: { $lt: limit } },
        {
          $inc: { groundedRequestCount: 1 },
          $setOnInsert: { day },
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
      ))
      return Boolean(usage)
    } catch (error) {
      if (error?.code !== 11000) throw error
      const usage = await lean(usageModel.findOneAndUpdate(
        { day, groundedRequestCount: { $lt: limit } },
        { $inc: { groundedRequestCount: 1 } },
        { new: true, runValidators: true },
      ))
      return Boolean(usage)
    }
  }

  return {
    isConnected: () => researchModel.db?.readyState === 1,
    getResearch,
    getLatestResearch,
    claimResearch,
    updateResearch,
    getProgress,
    saveProgress,
    claimDailyUsage,
  }
}

const companyResearchRepository = createCompanyResearchRepository()

module.exports = { companyResearchRepository, createCompanyResearchRepository }
