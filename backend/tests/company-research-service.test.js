const assert = require('node:assert/strict')
const { test } = require('node:test')
const { GoogleGenAI } = require('@google/genai')
const {
  companySlugForName,
  createCompanyResearchService,
} = require('../src/services/company-research-service')
const { buildResearchQueries } = require('../src/services/web-search-service')

const sourceUrl = 'https://careers.acme.example/engineering'

function makePayload(overrides = {}) {
  return {
    overview: {
      description: 'Acme builds cloud infrastructure products.',
      industry: 'Cloud computing',
      products: ['Cloud platform'],
      technicalDomains: ['Distributed systems'],
      officialWebsite: sourceUrl,
      careersPage: sourceUrl,
      roleSummary: 'The role focuses on infrastructure engineering.',
      sourceUrls: [sourceUrl],
    },
    hiringProcess: [{
      stage: 'Technical interview',
      evaluation: 'Reported focus on problem solving.',
      topics: ['Algorithms'],
      practiceTasks: ['Explain complexity trade-offs.'],
      sourceUrls: [sourceUrl],
    }],
    roleTechnicalTopics: [{
      topic: 'Distributed systems',
      description: 'Review service boundaries and failure handling.',
      sourceUrls: [sourceUrl],
    }],
    dsaPreparation: [{
      topic: 'Graph traversal',
      rationale: 'Practice a common problem-solving pattern.',
      practiceTasks: ['Implement breadth-first search.'],
      sourceUrls: [],
    }],
    roadmap: [{
      title: 'Data structures and algorithms',
      priority: 'high',
      rationale: 'A role-relevant foundation.',
      concepts: ['Arrays', 'Graphs'],
      practiceTasks: ['Solve a graph traversal problem.'],
      resources: [{
        title: 'Engineering guide',
        description: 'A referenced guide.',
        type: 'documentation',
        url: sourceUrl,
        relevance: 'Useful for this role.',
        sourceUrls: [sourceUrl],
      }],
      effortHours: 8,
      sourceUrls: [sourceUrl],
    }],
    questions: [{
      question: 'How would you design a rate limiter?',
      category: 'System design',
      difficulty: 'medium',
      relevance: 'Practice for a backend engineering role.',
      kind: 'reported_interview',
      sourceUrls: [sourceUrl],
    }, {
      question: 'Implement a graph traversal.',
      category: 'Coding',
      difficulty: 'medium',
      relevance: 'Build graph fundamentals.',
      kind: 'generated_practice',
      sourceUrls: [],
    }],
    resources: [{
      title: 'Engineering guide',
      description: 'A referenced guide.',
      type: 'documentation',
      url: sourceUrl,
      relevance: 'Useful for this role.',
      sourceUrls: [sourceUrl],
    }],
    behavioralQuestions: [{
      question: 'Tell me about a project you are proud of.',
      guidance: 'Use a real example and explain your contribution.',
      sourceUrls: [],
    }],
    mockInterviewRecommendations: [{
      title: 'Practice explaining trade-offs',
      rationale: 'Use a timed mock to structure technical explanations.',
      focusTopics: ['Distributed systems'],
      sourceUrls: [],
    }],
    weeklyPlan: [{
      week: 1,
      focus: 'Core problem solving',
      tasks: ['Practice arrays and graphs'],
      checkpoint: 'Complete a timed mock.',
    }],
    ...overrides,
  }
}

function createRepository() {
  const records = new Map()
  const progress = new Map()
  const keyFor = (slug, roleKey) => `${slug}:${roleKey}`
  return {
    records,
    isConnected: () => true,
    async getResearch(slug, roleKey) {
      return records.get(keyFor(slug, roleKey)) || null
    },
    async getLatestResearch(slug) {
      return [...records.values()]
        .filter((record) => record.companySlug === slug)
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0] || null
    },
    async claimResearch(input) {
      const key = keyFor(input.companySlug, input.roleKey)
      const existing = records.get(key)
      if (existing?.status === 'researching'
        && new Date(existing.startedAt).getTime() >= input.staleBefore.getTime()) {
        return { claimed: false, record: existing }
      }
      const record = {
        ...(existing || {}),
        ...input,
        status: 'researching',
        result: existing?.result || null,
        sources: existing?.sources || [],
        updatedAt: input.now,
      }
      records.set(key, record)
      return { claimed: true, record }
    },
    async updateResearch(slug, roleKey, updates) {
      const key = keyFor(slug, roleKey)
      const record = { ...records.get(key), ...updates, updatedAt: new Date() }
      records.set(key, record)
      return record
    },
    async getProgress(userId, slug, roleKey) {
      return progress.get(`${userId}:${slug}:${roleKey}`) || null
    },
    async saveProgress(userId, slug, roleKey, completedTaskIds) {
      const record = { userId, companySlug: slug, roleKey, completedTaskIds }
      progress.set(`${userId}:${slug}:${roleKey}`, record)
      return record
    },
    async claimDailyUsage() { return true },
  }
}

function makeWebSearch({ sources = [{
  title: 'Acme Careers',
  url: sourceUrl,
  domain: 'careers.acme.example',
  snippet: 'Acme engineering roles and careers information.',
}], failedCategories = [] } = {}) {
  const calls = []
  return {
    calls,
    async search(query, { category }) {
      calls.push({ query, category })
      if (failedCategories.includes(category)) {
        throw Object.assign(new Error('search unavailable'), {
          provider: 'web_search',
          reason: 'web_search_unavailable',
        })
      }
      if (category !== 'official_hiring') return []
      return sources.map((source) => ({ ...source, category, retrievedAt: '2026-11-27T00:00:00.000Z' }))
    },
  }
}

function makeService({
  payload = makePayload(),
  model = 'gemini-3.1-flash-lite',
  clientError,
  now = () => new Date('2026-11-27T00:00:00.000Z'),
  repo = createRepository(),
  webSearch = makeWebSearch(),
} = {}) {
  const calls = []
  const jobs = []
  const client = {
    interactions: {
      async create(request, options) {
        calls.push({ request, options })
        if (clientError) throw clientError
        const outputText = JSON.stringify(payload)
        return { output_text: outputText }
      },
    },
  }
  const service = createCompanyResearchService({
    apiKey: 'test-only-not-a-real-key',
    model,
    webSearch,
    client,
    repository: repo,
    now,
    schedule: (job) => jobs.push(job),
    logger: { error() {} },
  })
  return { service, calls, jobs, repo, webSearch }
}

test('research model defaults independently from the interview feedback model', () => {
  const configPath = require.resolve('../src/config/env')
  const previousResearchModel = process.env.GEMINI_RESEARCH_MODEL
  const previousFeedbackModel = process.env.GEMINI_MODEL
  const previousTavilyKey = process.env.TAVILY_API_KEY
  const previousConfig = require.cache[configPath]
  process.env.GEMINI_RESEARCH_MODEL = ''
  process.env.GEMINI_MODEL = 'feedback-model-test-value'
  process.env.TAVILY_API_KEY = 'test-only-tavily-key'

  try {
    delete require.cache[configPath]
    const config = require(configPath)
    assert.equal(config.geminiResearchModel, 'gemini-3.1-flash-lite')
    assert.equal(config.geminiModel, 'feedback-model-test-value')
    assert.equal(config.tavilyApiKey, 'test-only-tavily-key')
  } finally {
    if (previousResearchModel === undefined) delete process.env.GEMINI_RESEARCH_MODEL
    else process.env.GEMINI_RESEARCH_MODEL = previousResearchModel
    if (previousFeedbackModel === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = previousFeedbackModel
    if (previousTavilyKey === undefined) delete process.env.TAVILY_API_KEY
    else process.env.TAVILY_API_KEY = previousTavilyKey
    delete require.cache[configPath]
    if (previousConfig) require.cache[configPath] = previousConfig
  }
})

test('company slugs are stable and distinguish normalized names', () => {
  assert.equal(companySlugForName(' Café Systems '), companySlugForName('cafe systems'))
  assert.notEqual(companySlugForName('Acme Systems'), companySlugForName('Acme-Systems Inc'))
  assert.match(companySlugForName('Google'), /^google-[a-f0-9]{8}$/)
})

test('backend company slugs match frontend UTF-8 normalization for Unicode names', async () => {
  const { normalizeCompanySlug } = await import(
    '../../frontend/src/pages/Companies/company-intelligence.js'
  )

  for (const company of ['Café Systems', '東京技術', 'شركة النظم']) {
    assert.equal(companySlugForName(company), normalizeCompanySlug(company))
  }
})

test('blank optional roles use the same default role throughout research', async () => {
  const { service, jobs } = makeService()
  const started = await service.startResearch({ company: 'Acme', role: '  ' })

  assert.equal(started.role, 'Software Engineer')
  await jobs.shift()()

  const record = await service.getResearch(started.companySlug, 'Software Engineer')
  assert.equal(record.role, 'Software Engineer')
  assert.equal(record.result.overview.role, 'Software Engineer')
})

test('research provider summarizes separate search evidence without Google Search grounding', async () => {
  const { service, calls, jobs, repo, webSearch } = makeService()
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })

  assert.equal(started.status, 'researching')
  assert.equal(calls.length, 0)
  assert.equal(jobs.length, 1)
  await jobs.shift()()

  const record = await service.getResearch(started.companySlug, 'Backend Engineer')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].request.model, 'gemini-3.1-flash-lite')
  assert.equal(Object.hasOwn(calls[0].request, 'tools'), false)
  assert.equal(calls[0].request.input.includes('Acme Careers'), true)
  assert.equal(calls[0].request.input.includes(sourceUrl), true)
  assert.equal(calls[0].request.input.includes('engineering roles and careers information'), true)
  assert.equal(calls[0].request.store, false)
  assert.equal(calls[0].options.retries.strategy, 'none')
  assert.equal(record.status, 'completed')
  assert.equal(webSearch.calls.length, 6)
  assert.equal(record.sources[0].url, sourceUrl)
  assert.equal(record.sources[0].domain, 'careers.acme.example')
  assert.equal(record.sources[0].snippet, 'Acme engineering roles and careers information.')
  assert.equal(record.sources[0].category, 'official_hiring')
  assert.equal(record.sources[0].verificationStatus, 'snippet_only')
  assert.equal(record.sources[0].publicationDate, null)
  assert.equal(record.result.overview.description, 'Acme builds cloud infrastructure products.')
  assert.equal(record.result.overview.officialWebsite, '')
  assert.equal(record.result.roleTechnicalTopics.length, 1)
  assert.equal(record.result.dsaPreparation.length, 1)
  assert.equal(record.result.mockInterviewRecommendations.length, 1)
  assert.ok(record.result.roadmap[0].taskId)
  assert.equal(repo.records.size, 1)
})

test('Google GenAI SDK summarization uses the v1 Interactions endpoint without grounding (mock transport)', async () => {
  const requests = []
  const jobs = []
  const service = createCompanyResearchService({
    apiKey: 'test-only-not-a-real-key',
    model: 'gemini-3.1-flash-lite',
    clientFactory: async (apiKey) => new GoogleGenAI({
      apiKey,
      httpOptions: {
        fetch: async (input, init) => {
          const request = new Request(input, init)
          requests.push({ url: request.url, body: await request.clone().json() })
          return new Response(JSON.stringify({
            id: 'mock-interaction',
            model: 'gemini-3.1-flash-lite',
            status: 'completed',
            steps: [{
              type: 'model_output',
              content: [{
                type: 'text',
                text: JSON.stringify(makePayload()),
              }],
            }],
          }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        },
      },
    }),
    repository: createRepository(),
    webSearch: makeWebSearch({ sources: [] }),
    schedule: (job) => jobs.push(job),
    logger: { error() {} },
  })

  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()

  assert.equal(requests.length, 1)
  assert.equal(
    new URL(requests[0].url).origin + new URL(requests[0].url).pathname,
    'https://generativelanguage.googleapis.com/v1/interactions',
  )
  assert.equal(requests[0].body.model, 'gemini-3.1-flash-lite')
  assert.equal(Object.hasOwn(requests[0].body, 'tools'), false)
  assert.equal(requests[0].body.input.includes('"evidence":[]'), true)
  assert.equal(requests[0].body.store, false)
  assert.equal((await service.getResearch(started.companySlug, 'Backend Engineer')).status, 'partial')
})

test('cached research and duplicate concurrent starts do not trigger another search', async () => {
  const { service, calls, jobs, repo } = makeService()
  const first = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  const second = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  assert.equal(first.status, 'researching')
  assert.equal(second.status, 'researching')
  assert.equal(jobs.length, 1)
  await jobs.shift()()
  const cached = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  assert.equal(cached.status, 'completed')
  assert.equal(calls.length, 1)
  assert.equal(jobs.length, 0)

  const withoutSearchKey = makeService({
    repo,
    webSearch: { isConfigured: () => false, async search() { return [] } },
  })
  const cachedWithoutSearchKey = await withoutSearchKey.service.startResearch({
    company: 'Acme',
    role: 'Backend Engineer',
  })
  assert.equal(cachedWithoutSearchKey.status, 'completed')
  assert.equal(withoutSearchKey.jobs.length, 0)
})

test('company-specific facts are omitted when separate search returns no sources', async () => {
  const payload = makePayload()
  const { service, jobs } = makeService({
    payload,
    webSearch: makeWebSearch({ sources: [] }),
  })
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const record = await service.getResearch(started.companySlug, 'Backend Engineer')

  assert.equal(record.status, 'partial')
  assert.equal(record.result.overview.description, '')
  assert.deepEqual(record.result.hiringProcess, [])
  assert.equal(record.result.questions[0].kind, 'generated_practice')
  assert.deepEqual(record.sources, [])
  assert.equal(record.result.coverage.companySpecific, false)
})

test('only URLs present in search results can support claims and reported questions', async () => {
  const candidateUrl = 'https://www.geeksforgeeks.org/acme-interview-experience/'
  const payload = makePayload()
  payload.overview.sourceUrls = ['https://invented.example/company/facts']
  payload.questions[0].kind = 'official_sample'
  payload.questions[0].sourceUrls = [candidateUrl]
  const webSearch = {
    async search(_query, { category }) {
      return category === 'candidate_experiences'
        ? [{
          title: 'Acme Interview Experience',
          url: candidateUrl,
          domain: 'www.geeksforgeeks.org',
          snippet: 'A candidate describes a technical interview.',
          category,
          retrievedAt: '2026-11-27T00:00:00.000Z',
        }]
        : []
    },
  }
  const { service, jobs } = makeService({ payload, webSearch })
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const research = await service.getResearch(started.companySlug, 'Backend Engineer')

  assert.equal(research.result.overview.description, '')
  assert.deepEqual(research.result.overview.sourceUrls, [])
  assert.equal(research.result.questions[0].kind, 'reported_interview')
  assert.deepEqual(research.result.questions[0].sourceUrls, [candidateUrl])
  assert.equal(research.sources[0].sourceType, 'candidate_report')
})

test('search query generation covers company, hiring, role, interview, DSA, and learning topics', () => {
  const queries = buildResearchQueries('Northwind Labs', 'Platform Engineer')
  assert.equal(queries.length, 6)
  assert.ok(queries.every(({ query }) => query.includes('"Northwind Labs"') || query.includes('"Platform Engineer"')))
  assert.deepEqual(queries.map(({ category }) => category), [
    'official_hiring',
    'engineering_docs',
    'role_requirements',
    'candidate_experiences',
    'technical_preparation',
    'learning_resources',
  ])
})

test('failed search categories yield partial research while preserving successful sources', async () => {
  const webSearch = makeWebSearch({ failedCategories: ['candidate_experiences'] })
  const { service, jobs } = makeService({ webSearch })
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const research = await service.getResearch(started.companySlug, 'Backend Engineer')

  assert.equal(research.status, 'partial')
  assert.equal(research.errorReason, 'web_search_partial')
  assert.equal(research.sources.length, 1)
  assert.equal(research.result.coverage.search.provider, 'Tavily')
  assert.deepEqual(research.result.coverage.search.failedCategories, ['candidate_experiences'])
})

test('all failed search categories fail without calling Gemini', async () => {
  const webSearch = makeWebSearch({
    failedCategories: [
      'official_hiring',
      'engineering_docs',
      'role_requirements',
      'candidate_experiences',
      'technical_preparation',
      'learning_resources',
    ],
  })
  const { service, calls, jobs } = makeService({ webSearch })
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const research = await service.getResearch(started.companySlug, 'Backend Engineer')

  assert.equal(research.status, 'failed')
  assert.equal(research.errorReason, 'web_search_unavailable')
  assert.equal(calls.length, 0)
})

test('rate-limit errors preserve previously cached research on refresh', async () => {
  const repo = createRepository()
  const first = makeService({ repo })
  const created = await first.service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await first.jobs.shift()()
  const before = await first.service.getResearch(created.companySlug, 'Backend Engineer')
  const second = makeService({
    repo,
    clientError: Object.assign(new Error('quota'), { status: 429 }),
  })
  const refreshing = await second.service.startResearch(
    { company: 'Acme', role: 'Backend Engineer' },
    { force: true },
  )
  assert.equal(refreshing.status, 'researching')
  await second.jobs.shift()()
  const after = await second.service.getResearch(created.companySlug, 'Backend Engineer')
  assert.equal(after.status, 'stale')
  assert.equal(after.errorReason, 'gemini_rate_limited')
  assert.deepEqual(after.result, before.result)
})

test('preparation progress is authenticated-user scoped and rejects unknown task ids', async () => {
  const { service, jobs } = makeService()
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const research = await service.getResearch(started.companySlug, 'Backend Engineer')
  const taskId = research.result.roadmap[0].taskId
  const saved = await service.saveProgress(
    'user-1',
    started.companySlug,
    'Backend Engineer',
    [taskId],
  )
  assert.equal(saved.completedTaskIds.length, 1)
  assert.equal(saved.completionPercentage, 50)
  const otherUser = await service.getProgress('user-2', started.companySlug, 'Backend Engineer')
  assert.deepEqual(otherUser.completedTaskIds, [])
  await assert.rejects(
    service.saveProgress('user-1', started.companySlug, 'Backend Engineer', ['not-a-task']),
    { statusCode: 400 },
  )
})

test('missing configuration and invalid inputs fail clearly without scheduling a search', async () => {
  const repo = createRepository()
  const jobs = []
  const service = createCompanyResearchService({
    apiKey: '',
    repository: repo,
    schedule: (job) => jobs.push(job),
    logger: { error() {} },
  })
  await assert.rejects(
    service.startResearch({ company: '<script>', role: 'Backend Engineer' }),
    { name: 'ZodError' },
  )
  await assert.rejects(
    service.startResearch({ company: 'Acme', role: 'Backend Engineer' }),
    (error) => error.statusCode === 503 && error.message.includes('GEMINI_API_KEY'),
  )
  assert.equal(jobs.length, 0)
})

test('daily research quota blocks new research before scheduling a provider request', async () => {
  const repo = createRepository()
  repo.claimDailyUsage = async () => false
  const { service, jobs } = makeService({ repo })
  await assert.rejects(
    service.startResearch({ company: 'Acme', role: 'Backend Engineer' }),
    (error) => error.statusCode === 429 && error.message.includes('Try again tomorrow'),
  )
  assert.equal(jobs.length, 0)
})

test('missing search configuration fails before consuming daily usage or scheduling work', async () => {
  const repo = createRepository()
  let dailyUsageClaims = 0
  repo.claimDailyUsage = async () => {
    dailyUsageClaims += 1
    return true
  }
  const webSearch = {
    isConfigured: () => false,
    async search() {
      throw new Error('Search must not run without configuration')
    },
  }
  const { service, jobs } = makeService({ repo, webSearch })

  await assert.rejects(
    service.startResearch({ company: 'Acme', role: 'Backend Engineer' }),
    (error) => error.statusCode === 503 && error.message.includes('TAVILY_API_KEY'),
  )
  assert.equal(dailyUsageClaims, 0)
  assert.equal(jobs.length, 0)
  assert.equal(repo.records.size, 0)
})

test('GEMINI_RESEARCH_MODEL overrides the independent research default', async () => {
  const configPath = require.resolve('../src/config/env')
  const servicePath = require.resolve('../src/services/company-research-service')
  const previousModel = process.env.GEMINI_RESEARCH_MODEL
  const previousConfig = require.cache[configPath]
  const previousService = require.cache[servicePath]
  const requests = []
  process.env.GEMINI_RESEARCH_MODEL = 'configured-research-model'

  try {
    delete require.cache[configPath]
    delete require.cache[servicePath]
    const { createCompanyResearchService: createConfiguredService } = require(servicePath)
    const jobs = []
    const service = createConfiguredService({
      apiKey: 'test-only-not-a-real-key',
      repository: createRepository(),
      client: {
        interactions: {
          async create(request) {
            requests.push(request)
            return { output_text: JSON.stringify(makePayload()), steps: [] }
          },
        },
      },
      webSearch: makeWebSearch(),
      schedule: (job) => jobs.push(job),
      logger: { error() {} },
    })
    await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
    await jobs.shift()()
    assert.equal(requests[0].model, 'configured-research-model')
  } finally {
    if (previousModel === undefined) delete process.env.GEMINI_RESEARCH_MODEL
    else process.env.GEMINI_RESEARCH_MODEL = previousModel
    delete require.cache[configPath]
    delete require.cache[servicePath]
    if (previousConfig) require.cache[configPath] = previousConfig
    if (previousService) require.cache[servicePath] = previousService
  }
})

test('temporary provider failures are reported without exposing provider messages', async () => {
  const { service, jobs } = makeService({
    clientError: Object.assign(new Error('provider internals and secrets are not user copy'), {
      status: 503,
    }),
  })
  const started = await service.startResearch({ company: 'Acme', role: 'Backend Engineer' })
  await jobs.shift()()
  const record = await service.getResearch(started.companySlug, 'Backend Engineer')
  assert.equal(record.status, 'failed')
  assert.equal(record.errorReason, 'gemini_provider_error')
  assert.equal(JSON.stringify(record).includes('provider internals'), false)
})
