import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCompanySearchUrl,
  getProgressSummary,
  getResearchStatusLabel,
  getResearchTasks,
  getSourceTypeLabel,
  isValidCompanyName,
  normalizeCompanyName,
  normalizeCompanySlug,
} from '../src/pages/Companies/company-intelligence.js'

test('company slugs normalize names and append a stable FNV-1a hash', () => {
  assert.equal(normalizeCompanyName('  Café & Équipe  '), 'cafe & equipe')
  assert.equal(normalizeCompanyName('A\u1ab0'), 'a')
  assert.equal(normalizeCompanySlug('  Café & Équipe  '), 'cafe-equipe-dd83c099')
  assert.equal(normalizeCompanySlug('!!!'), 'company-2d53a722')
  assert.equal(normalizeCompanySlug('Café'), normalizeCompanySlug('Cafe'))
})

test('company slug limits the base while preserving the hash suffix', () => {
  const slug = normalizeCompanySlug('A'.repeat(90))
  const [base, hash] = [slug.slice(0, -9), slug.slice(-8)]
  assert.equal(base.length, 60)
  assert.match(hash, /^[0-9a-f]{8}$/)
})

test('company search URLs preserve company and optional role in query params', () => {
  assert.equal(
    buildCompanySearchUrl('North & South', ' Product Designer '),
    '/companies/north-south-7e1cd26f?company=North+%26+South&role=Product+Designer',
  )
  assert.equal(buildCompanySearchUrl('Acme', '  '), '/companies/acme-45fd71af?company=Acme')
  assert.equal(buildCompanySearchUrl('  '), '')
  assert.equal(buildCompanySearchUrl('New Company Ltd').startsWith('/companies/new-company-ltd-'), true)
  assert.equal(isValidCompanyName('Acme Robotics'), true)
  assert.equal(isValidCompanyName('!!!'), false)
})

test('research status and source type helpers show backend-provided distinctions', () => {
  assert.equal(getResearchStatusLabel('partial'), 'Partial research')
  assert.equal(getResearchStatusLabel('researching'), 'Research in progress')
  assert.equal(getSourceTypeLabel({ sourceType: 'official-careers' }), 'Official Careers')
  assert.equal(getSourceTypeLabel({ sourceType: 'official_candidate' }), 'Potential official source · snippet only')
  assert.equal(getSourceTypeLabel({ sourceType: 'candidate_report' }), 'Candidate-reported · snippet only')
  assert.equal(getSourceTypeLabel({}), 'Uncategorized source')
})

test('roadmap and resource tasks produce stable progress summaries', () => {
  const tasks = getResearchTasks({
    roadmap: ['System design', { title: 'Behavioral stories' }],
    resources: [{ name: 'Engineering blog', url: 'https://example.com' }],
  })
  assert.deepEqual(tasks.map(({ id, kind }) => [id, kind]), [
    [`topic:${normalizeCompanySlug('System design')}`, 'topic'],
    [`topic:${normalizeCompanySlug('Behavioral stories')}`, 'topic'],
    [`resource:${normalizeCompanySlug('Engineering blog')}`, 'resource'],
  ])
  assert.deepEqual(getProgressSummary(tasks, [`topic:${normalizeCompanySlug('System design')}`, `resource:${normalizeCompanySlug('Engineering blog')}`]), {
    completedCount: 2,
    totalCount: 3,
    completionPercentage: 67,
  })
  assert.deepEqual(getProgressSummary([], []), { completedCount: 0, totalCount: 0, completionPercentage: 0 })
})

test('preparation checklist uses server task identifiers for persisted progress', () => {
  const tasks = getResearchTasks({
    roadmap: [{ title: 'Graph practice', taskId: 'topic-graph-practice-abc12345' }],
    resources: [{ title: 'Official docs', taskId: 'resource-official-docs-def67890' }],
  })

  assert.deepEqual(tasks.map((task) => task.id), [
    'topic-graph-practice-abc12345',
    'resource-official-docs-def67890',
  ])
  assert.deepEqual(
    getProgressSummary(tasks, ['topic-graph-practice-abc12345']),
    { completedCount: 1, totalCount: 2, completionPercentage: 50 },
  )
})
