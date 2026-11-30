const mongoose = require('mongoose')

const EvaluationContextSchema = new mongoose.Schema({
  domain: { type: String, required: true, trim: true },
  topic: { type: String, required: true, trim: true },
  questionIntent: { type: String, required: true, trim: true },
  referenceAnswer: { type: String, required: true, trim: true },
  expectedConcepts: {
    type: [{ type: String, required: true, trim: true }],
    required: true,
  },
}, { _id: false })

const QuestionEvaluationContextSchema = new mongoose.Schema({
  questionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Question',
    required: true,
  },
  questionTextHash: { type: String, required: true },
  referenceAnswerHash: { type: String, required: true },
  context: { type: EvaluationContextSchema, required: true },
  source: {
    type: String,
    enum: ['human', 'question_knowledge', 'provider'],
    required: true,
  },
  status: {
    type: String,
    enum: ['generated', 'approved'],
    required: true,
  },
  providerName: { type: String, default: null },
  provenance: { type: mongoose.Schema.Types.Mixed, default: null },
  validation: { type: mongoose.Schema.Types.Mixed, default: null },
  generatedAt: { type: Date, default: null },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: String, default: null },
}, { timestamps: true })

QuestionEvaluationContextSchema.index({ questionId: 1 }, { unique: true })

module.exports = mongoose.models.QuestionEvaluationContext
  || mongoose.model('QuestionEvaluationContext', QuestionEvaluationContextSchema)
