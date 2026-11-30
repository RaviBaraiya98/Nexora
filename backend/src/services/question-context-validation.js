const STOP_WORDS = new Set([
  'about', 'after', 'also', 'and', 'are', 'between', 'can', 'describe',
  'difference', 'different', 'does', 'explain', 'for', 'from', 'give',
  'how', 'into', 'its', 'more', 'most', 'that', 'the', 'their', 'them',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'what',
  'when', 'where', 'which', 'while', 'with', 'would', 'why', 'you',
])

const PLACEHOLDERS = new Set([
  'general',
  'general technology',
  'n a',
  'na',
  'not available',
  'not known',
  'technical',
  'technical question',
  'unknown',
])

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function terms(value) {
  return new Set(
    (normalizeText(value).match(/[a-z0-9+#.]+/g) || [])
      .map((term) => term.replace(/^\.+|\.+$/g, ''))
      .filter((term) => term.length > 2 && !STOP_WORDS.has(term)),
  )
}

function normalizeConcepts(value) {
  if (Array.isArray(value)) {
    if (!value.length || !value.every((item) => typeof item === 'string' && item.trim())) {
      return null
    }
    return [...new Set(value.map((item) => item.trim()))]
  }
  if (typeof value !== 'string') return null
  const concepts = value.split(/\s*\|\s*|\s*;\s*/).map((item) => item.trim()).filter(Boolean)
  return concepts.length ? [...new Set(concepts)] : null
}

function normalizeContext(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null
  const concepts = normalizeConcepts(
    context.expectedConcepts ?? context.expected_concepts,
  )
  const normalized = {
    domain: context.domain,
    topic: context.topic,
    questionIntent: context.questionIntent ?? context.question_intent,
    referenceAnswer: context.referenceAnswer ?? context.reference_answer,
    expectedConcepts: concepts,
  }
  if (
    !['domain', 'topic', 'questionIntent', 'referenceAnswer'].every(
      (key) => typeof normalized[key] === 'string' && normalized[key].trim(),
    )
    || !concepts
  ) return null

  return {
    domain: normalized.domain.trim(),
    topic: normalized.topic.trim(),
    questionIntent: normalized.questionIntent.trim(),
    referenceAnswer: normalized.referenceAnswer.trim(),
    expectedConcepts: concepts,
  }
}

function validateGeneratedContext(question, context) {
  const normalized = normalizeContext(context)
  if (!normalized) {
    return { valid: false, reason: 'generated_context_incomplete' }
  }

  if (
    normalized.domain.length < 3
    || normalized.domain.length > 100
    || normalized.topic.length < 3
    || normalized.topic.length > 160
    || normalized.questionIntent.length < 8
    || normalized.questionIntent.length > 500
    || normalized.referenceAnswer.length < 30
    || normalized.referenceAnswer.length > 5000
    || normalized.expectedConcepts.length < 2
    || normalized.expectedConcepts.length > 12
    || normalized.expectedConcepts.some((concept) => concept.length > 160)
    || PLACEHOLDERS.has(normalizeText(normalized.domain))
    || PLACEHOLDERS.has(normalizeText(normalized.topic))
  ) {
    return { valid: false, reason: 'generated_context_too_generic' }
  }

  const referenceTerms = terms(normalized.referenceAnswer)
  const topicTerms = terms(normalized.topic)
  const questionTerms = terms(question)
  const intentTerms = terms(normalized.questionIntent)
  if (referenceTerms.size < 5 || questionTerms.size === 0) {
    return { valid: false, reason: 'generated_context_not_specific' }
  }

  const questionOverlap = [...questionTerms].filter(
    (term) => referenceTerms.has(term),
  )
  if (!questionOverlap.length) {
    return { valid: false, reason: 'reference_answer_not_relevant' }
  }
  if (
    topicTerms.size > 0
    && ![...topicTerms].some(
      (term) => questionTerms.has(term) || referenceTerms.has(term),
    )
  ) {
    return { valid: false, reason: 'reference_answer_not_relevant' }
  }
  if (
    ![...intentTerms].some(
      (term) => questionTerms.has(term)
        || topicTerms.has(term)
        || referenceTerms.has(term),
    )
  ) {
    return { valid: false, reason: 'generated_context_not_specific' }
  }

  const conceptsRelevant = normalized.expectedConcepts.every((concept) => {
    const conceptTerms = terms(concept)
    return conceptTerms.size > 0
      && [...conceptTerms].some((term) => referenceTerms.has(term))
  })
  if (!conceptsRelevant) {
    return { valid: false, reason: 'expected_concepts_not_relevant' }
  }

  return {
    valid: true,
    context: normalized,
    checks: {
      required_fields_present: true,
      question_terms_overlap_reference: true,
      expected_concepts_overlap_reference: true,
      non_generic_domain_and_topic: true,
      sufficiently_specific_reference: true,
    },
  }
}

module.exports = {
  normalizeContext,
  normalizeText,
  validateGeneratedContext,
}
