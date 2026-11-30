const mongoose = require('mongoose')

const CompanyResearchSchema = new mongoose.Schema({
  companySlug: { type: String, required: true },
  companyName: { type: String, required: true },
  roleKey: { type: String, required: true },
  role: { type: String, required: true },
  status: {
    type: String,
    enum: ['researching', 'completed', 'partial', 'failed', 'stale'],
    required: true,
    default: 'researching',
  },
  result: { type: mongoose.Schema.Types.Mixed, default: null },
  sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
  errorReason: { type: String, default: null },
  startedAt: { type: Date, default: null },
  researchedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
}, { timestamps: true })

CompanyResearchSchema.index({ companySlug: 1, roleKey: 1 }, { unique: true })
CompanyResearchSchema.index({ companySlug: 1, updatedAt: -1 })

module.exports = mongoose.models.CompanyResearch
  || mongoose.model('CompanyResearch', CompanyResearchSchema)
