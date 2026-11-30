const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  buildResearchQueries,
  createTavilySearchService,
  deduplicateSearchResults,
  normalizedSearchUrl,
} = require('../src/services/web-search-service')

const retrievedAt = new Date('2026-11-27T00:00:00.000Z')

function tavilyResponse(results = [{
  title: 'Example Careers',
  url: 'https://careers.example.com/jobs',
  content: 'Engineering roles and current openings.',
  score: 0.9,
}]) {
  return new Response(JSON.stringify({ results }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('Tavily search sends arbitrary company queries and returns attributed source metadata', async () => {
  let request
  const service = createTavilySearchService({
    apiKey: 'test-only-key',
    now: () => retrievedAt,
    fetchImpl: async (url, options) => {
      request = { url, options }
      return tavilyResponse()
    },
  })

  const results = await service.search('"Northwind Robotics" careers hiring "Platform Engineer"', {
    category: 'official_hiring',
  })

  assert.equal(request.url, 'https://api.tavily.com/search')
  assert.equal(request.options.method, 'POST')
  assert.equal(request.options.headers.Authorization, 'Bearer test-only-key')
  assert.equal(request.options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(request.options.body), {
    query: '"Northwind Robotics" careers hiring "Platform Engineer"',
    search_depth: 'basic',
    max_results: 6,
    include_answer: false,
    include_raw_content: false,
  })
  assert.deepEqual(results, [{
    title: 'Example Careers',
    url: 'https://careers.example.com/jobs',
    domain: 'careers.example.com',
    snippet: 'Engineering roles and current openings.',
    category: 'official_hiring',
    retrievedAt: retrievedAt.toISOString(),
    verificationStatus: 'snippet_only',
  }])
})

test('search query generation covers all six categories for arbitrary company and role names', () => {
  const queries = buildResearchQueries('Northwind Robotics', 'Platform Engineer')

  assert.equal(queries.length, 6)
  assert.deepEqual(queries.map(({ category }) => category), [
    'official_hiring',
    'engineering_docs',
    'role_requirements',
    'candidate_experiences',
    'technical_preparation',
    'learning_resources',
  ])
  assert.ok(queries.slice(0, 4).every(({ query }) => query.includes('"Northwind Robotics"')))
  assert.ok([0, 2, 3, 4, 5].every((index) => queries[index].query.includes('Platform Engineer')))
})

test('search URL validation rejects unsafe schemes, credentials, and local hosts', () => {
  assert.equal(normalizedSearchUrl('javascript:alert(1)'), null)
  assert.equal(normalizedSearchUrl('http://example.com'), null)
  assert.equal(normalizedSearchUrl('https://user:pass@example.com'), null)
  assert.equal(normalizedSearchUrl('https://localhost/private'), null)
  assert.equal(
    normalizedSearchUrl('https://example.com/jobs?utm_source=search#role'),
    'https://example.com/jobs',
  )
})

test('results are deduplicated after URL normalization and unsafe URLs are discarded', async () => {
  const service = createTavilySearchService({
    apiKey: 'test-only-key',
    fetchImpl: async () => tavilyResponse([
      { title: 'Original', url: 'https://example.com/jobs?utm_source=search#top', content: 'First' },
      { title: 'Duplicate', url: 'https://example.com/jobs', content: 'Second' },
      { title: 'Unsafe', url: 'javascript:alert(1)', content: '' },
      { title: '', url: 'https://example.com/no-title', content: 'Ignored' },
    ]),
  })

  const results = await service.search('Example company careers')

  assert.equal(results.length, 1)
  assert.equal(results[0].url, 'https://example.com/jobs')
  assert.equal(results[0].title, 'Original')
  assert.equal(results[0].domain, 'example.com')

  const unique = deduplicateSearchResults([
    { title: 'First', url: 'https://example.com/jobs?utm_source=search#top', snippet: 'First' },
    { title: 'Second', url: 'https://example.com/jobs', snippet: 'Second' },
  ])
  assert.equal(unique.length, 1)
})

test('missing Tavily key fails clearly without making a network request', async () => {
  let attempts = 0
  const service = createTavilySearchService({
    apiKey: '',
    fetchImpl: async () => {
      attempts += 1
      return tavilyResponse()
    },
  })

  assert.equal(service.isConfigured(), false)
  await assert.rejects(
    service.search('Example company careers'),
    (error) => error.reason === 'web_search_not_configured',
  )
  assert.equal(attempts, 0)
})

test('429 responses receive one bounded retry with the provider Retry-After value', async () => {
  let attempts = 0
  const delays = []
  const service = createTavilySearchService({
    apiKey: 'test-only-key',
    sleep: async (ms) => delays.push(ms),
    fetchImpl: async () => {
      attempts += 1
      if (attempts === 1) {
        return new Response('', {
          status: 429,
          headers: { 'Retry-After': '1' },
        })
      }
      return tavilyResponse()
    },
  })

  const results = await service.search('Example engineering')
  assert.equal(attempts, 2)
  assert.deepEqual(delays, [1000])
  assert.equal(results.length, 1)
})

test('authentication, access, quota, and invalid-request errors are classified without retries', async () => {
  for (const [status, reason] of [
    [401, 'web_search_authentication_failed'],
    [403, 'web_search_access_denied'],
    [402, 'web_search_quota_exceeded'],
    [432, 'web_search_quota_exceeded'],
    [400, 'web_search_invalid_request'],
    [404, 'web_search_endpoint_not_found'],
  ]) {
    let attempts = 0
    const service = createTavilySearchService({
      apiKey: 'test-only-key',
      fetchImpl: async () => {
        attempts += 1
        return new Response('', { status })
      },
    })
    await assert.rejects(
      service.search('Example role'),
      (error) => error.reason === reason && error.statusCode === status,
    )
    assert.equal(attempts, 1)
  }
})

test('timeouts and temporary provider errors use bounded retries', async () => {
  let timeoutAttempts = 0
  const timeoutService = createTavilySearchService({
    apiKey: 'test-only-key',
    timeoutMs: 5,
    retries: 0,
    fetchImpl: (_url, { signal }) => {
      timeoutAttempts += 1
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        }, { once: true })
      })
    },
  })
  await assert.rejects(
    timeoutService.search('Example role'),
    (error) => error.reason === 'web_search_timeout',
  )
  assert.equal(timeoutAttempts, 1)

  let providerAttempts = 0
  const providerService = createTavilySearchService({
    apiKey: 'test-only-key',
    sleep: async () => {},
    fetchImpl: async () => {
      providerAttempts += 1
      return providerAttempts === 1
        ? new Response('', { status: 503 })
        : tavilyResponse()
    },
  })
  assert.equal((await providerService.search('Example role')).length, 1)
  assert.equal(providerAttempts, 2)
})

test('invalid provider response is reported and not retried', async () => {
  let attempts = 0
  const service = createTavilySearchService({
    apiKey: 'test-only-key',
    fetchImpl: async () => {
      attempts += 1
      return new Response(JSON.stringify({ answer: 'not a result list' }), { status: 200 })
    },
  })

  await assert.rejects(
    service.search('Example role'),
    (error) => error.reason === 'web_search_invalid_response',
  )
  assert.equal(attempts, 1)
})
