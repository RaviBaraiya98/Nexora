const mongoose = require('mongoose')

const CompanyResearchUsageSchema = new mongoose.Schema({
  day: { type: String, required: true, unique: true },
  groundedRequestCount: { type: Number, required: true, default: 0 },
}, { timestamps: true })

module.exports = mongoose.models.CompanyResearchUsage
  || mongoose.model('CompanyResearchUsage', CompanyResearchUsageSchema)
