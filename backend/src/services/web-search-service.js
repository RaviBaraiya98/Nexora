const { tavilyApiKey } = require('../config/env')

const SEARCH_ENDPOINT = 'https://api.tavily.com/search'
const MAX_RESULTS_PER_QUERY = 6
const MAX_TITLE_LENGTH = 240
const MAX_SNIPPET_LENGTH = 1200
const MAX_URL_LENGTH = 2048
const SEARCH_CATEGORIES = Object.freeze([
  'official_hiring',
  'engineering_docs',
  'role_requirements',
  'candidate_experiences',
  'technical_preparation',
  'learning_resources',
])

class WebSearchError extends Error {
  constructor(message, { reason = 'web_search_unavailable', statusCode, retryAfterMs } = {}) {
    super(message)
    this.name = 'WebSearchError'
    this.provider = 'web_search'
    this.reason = reason
    this.statusCode = statusCode
    this.retryAfterMs = retryAfterMs
  }
}

function buildResearchQueries(company, role) {
  const companyTerm = `"${company}"`
  const roleTerm = `"${role}"`
  return [
    { category: 'official_hiring', query: `${companyTerm} careers hiring ${roleTerm}` },
    { category: 'engineering_docs', query: `${companyTerm} engineering blog technical documentation` },
    { category: 'role_requirements', query: `${companyTerm} ${roleTerm} job description requirements` },
    { category: 'candidate_experiences', query: `${companyTerm} ${roleTerm} interview experience questions` },
    { category: 'technical_preparation', query: `${roleTerm} technical interview DSA coding preparation` },
    { category: 'learning_resources', query: `${roleTerm} learning resources documentation coding practice` },
  ]
}

function cleanText(value, maxLength) {
  return (typeof value === 'string' ? value : '')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maxLength)
}

function normalizedSearchUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length > MAX_URL_LENGTH) return null
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (
    url.protocol !== 'https:'
    || !url.hostname
    || url.username
    || url.password
    || url.hostname === 'localhost'
    || url.hostname.endsWith('.localhost')
    || url.hostname.endsWith('.local')
  ) return null

  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|ref_src)$/iu.test(key)) url.searchParams.delete(key)
  }
  return url.toString()
}

function deduplicateSearchResults(results) {
  const unique = new Map()
  for (const result of results) {
    const url = normalizedSearchUrl(result?.url)
    if (!url || unique.has(url)) continue
    const domain = new URL(url).hostname.toLowerCase()
    const title = cleanText(result.title, MAX_TITLE_LENGTH)
    if (!title) continue
    unique.set(url, {
      ...result,
      title,
      url,
      domain,
      snippet: cleanText(result.snippet, MAX_SNIPPET_LENGTH),
    })
  }
  return [...unique.values()]
}

function retryAfterMilliseconds(value) {
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 2000)
  const date = Date.parse(value || '')
  return Number.isNaN(date) ? null : Math.max(0, Math.min(date - Date.now(), 2000))
}

function searchErrorForStatus(status, retryAfterMs) {
  if (status === 401) {
    return new WebSearchError('Search provider credentials were rejected.', {
      reason: 'web_search_authentication_failed',
      statusCode: status,
    })
  }
  if (status === 403) {
    return new WebSearchError('Search provider access was denied.', {
      reason: 'web_search_access_denied',
      statusCode: status,
    })
  }
  if (status === 402 || status === 432) {
    return new WebSearchError('Search provider free credits are exhausted.', {
      reason: 'web_search_quota_exceeded',
      statusCode: status,
    })
  }
  if (status === 429) {
    return new WebSearchError('Search provider rate limit was reached.', {
      reason: 'web_search_rate_limited',
      statusCode: status,
      retryAfterMs,
    })
  }
  if (status === 400) {
    return new WebSearchError('Search provider rejected the request.', {
      reason: 'web_search_invalid_request',
      statusCode: status,
    })
  }
  if (status === 404) {
    return new WebSearchError('Search provider endpoint was not found.', {
      reason: 'web_search_endpoint_not_found',
      statusCode: status,
    })
  }
  if (status === 408) {
    return new WebSearchError('Search provider request timed out.', {
      reason: 'web_search_timeout',
      statusCode: status,
    })
  }
  if (status >= 500) {
    return new WebSearchError('Search provider is temporarily unavailable.', {
      reason: 'web_search_provider_error',
      statusCode: status,
    })
  }
  return new WebSearchError('Search provider returned an unsuccessful response.', {
    reason: 'web_search_unavailable',
    statusCode: status,
  })
}

function isRetryable(error) {
  return [
    'web_search_rate_limited',
    'web_search_timeout',
    'web_search_provider_error',
    'web_search_unavailable',
  ].includes(error?.reason)
}

function createTavilySearchService({
  apiKey = tavilyApiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
  retries = 1,
  retryBaseMs = 300,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => new Date(),
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A Fetch-compatible implementation is required for web search.')
  }

  async function search(query, { category = 'other' } = {}) {
    if (typeof query !== 'string' || !query.trim()) {
      throw new TypeError('Search query must be a non-empty string.')
    }
    if (!apiKey) {
      throw new WebSearchError('Company web search is not configured. Set TAVILY_API_KEY on the backend.', {
        reason: 'web_search_not_configured',
      })
    }

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await fetchImpl(SEARCH_ENDPOINT, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: query.trim(),
            search_depth: 'basic',
            max_results: MAX_RESULTS_PER_QUERY,
            include_answer: false,
            include_raw_content: false,
          }),
          signal: controller.signal,
        })
        if (!response.ok) {
          throw searchErrorForStatus(
            response.status,
            retryAfterMilliseconds(response.headers?.get?.('retry-after')),
          )
        }

        let payload
        try {
          payload = await response.json()
        } catch {
          throw new WebSearchError('Search provider returned an invalid response.', {
            reason: 'web_search_invalid_response',
            statusCode: response.status,
          })
        }
        if (!Array.isArray(payload?.results)) {
          throw new WebSearchError('Search provider returned an invalid response.', {
            reason: 'web_search_invalid_response',
            statusCode: response.status,
          })
        }

        const retrievedAt = now().toISOString()
        return deduplicateSearchResults(payload.results.slice(0, MAX_RESULTS_PER_QUERY).map((result) => ({
          title: result?.title,
          url: result?.url,
          snippet: result?.content,
          category,
          retrievedAt,
          verificationStatus: 'snippet_only',
        })))
      } catch (error) {
        const normalizedError = error?.name === 'AbortError'
          ? new WebSearchError('Search request timed out.', { reason: 'web_search_timeout' })
          : error?.provider === 'web_search'
            ? error
            : new WebSearchError('Search provider could not be reached.', {
              reason: 'web_search_unavailable',
            })
        if (attempt >= retries || !isRetryable(normalizedError)) throw normalizedError
        const delay = normalizedError.retryAfterMs ?? retryBaseMs * (2 ** attempt)
        await sleep(delay)
      } finally {
        clearTimeout(timer)
      }
    }
    throw new WebSearchError('Search provider could not be reached.')
  }

  return {
    isConfigured: () => Boolean(apiKey),
    search,
  }
}

const companyWebSearchService = createTavilySearchService()

module.exports = {
  SEARCH_CATEGORIES,
  WebSearchError,
  buildResearchQueries,
  companyWebSearchService,
  createTavilySearchService,
  deduplicateSearchResults,
  normalizedSearchUrl,
}
