const mongoose = require('mongoose')

const CompanyPreparationProgressSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  companySlug: { type: String, required: true },
  roleKey: { type: String, required: true },
  completedTaskIds: { type: [String], default: [] },
}, { timestamps: true })

CompanyPreparationProgressSchema.index(
  { userId: 1, companySlug: 1, roleKey: 1 },
  { unique: true },
)

module.exports = mongoose.models.CompanyPreparationProgress
  || mongoose.model('CompanyPreparationProgress', CompanyPreparationProgressSchema)
