export function normalizeCompanyName(company) {
  return String(company || '')
    .trim()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

function fnv1aHash(value) {
  let hash = 0x811c9dc5
  const bytes = new TextEncoder().encode(value)
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function normalizeCompanySlug(company) {
  const normalizedName = normalizeCompanyName(company)
  const base = normalizedName
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '') || 'company'
  return `${base}-${fnv1aHash(normalizedName)}`
}

export function isValidCompanyName(company) {
  return /^[\p{L}\p{N}][\p{L}\p{N}\s&.,'’()/-]{1,119}$/u.test(String(company || '').trim())
}

export function buildCompanySearchUrl(company, role = '') {
  const name = String(company || '').trim()
  const slug = normalizeCompanySlug(name)
  if (!isValidCompanyName(name) || !slug) return ''

  const query = new URLSearchParams({ company: name })
  if (String(role || '').trim()) query.set('role', String(role).trim())
  return `/companies/${slug}?${query.toString()}`
}

export function formatCompanySlug(slug = '') {
  return String(slug)
    .replace(/-[0-9a-f]{8}$/i, '')
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function getResearchStatusLabel(status) {
  return {
    researching: 'Research in progress',
    completed: 'Research ready',
    partial: 'Partial research',
    failed: 'Research unavailable',
    stale: 'Research may be out of date',
  }[status] || 'Research not started'
}

export function getSourceTypeLabel(source) {
  const type = source?.type || source?.sourceType || source?.category
  if (!type) return 'Uncategorized source'
  const knownLabels = {
    official_candidate: 'Potential official source · snippet only',
    candidate_report: 'Candidate-reported · snippet only',
    third_party: 'Third-party result · snippet only',
    educational: 'Learning resource · snippet only',
  }
  if (knownLabels[type]) return knownLabels[type]
  return String(type)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function getTaskText(item) {
  if (typeof item === 'string') return item.trim()
  if (!item || typeof item !== 'object') return ''
  return String(item.title || item.topic || item.name || item.label || item.text || item.description || item.url || '').trim()
}

function toTaskId(kind, text) {
  return `${kind}:${normalizeCompanySlug(text) || 'item'}`
}

export function getResearchTasks(result) {
  const content = result?.sections ? { ...result, ...result.sections } : result
  const toList = (items) => {
    if (Array.isArray(items)) return items
    if (typeof items === 'string') return [items]
    if (items && typeof items === 'object') {
      const nested = items.items || items.topics || items.steps || items.resources
      return nested ? toList(nested) : Object.values(items)
    }
    return []
  }
  const topics = toList(content?.roadmap || content?.preparationRoadmap || content?.topics || [])
  const resources = toList(content?.resources || content?.resourceLinks || [])
  const tasks = []
  const seen = new Set()

  for (const [kind, items] of [['topic', topics], ['resource', resources]]) {
    for (const entry of items) {
      const text = getTaskText(entry)
      const savedId = entry && typeof entry === 'object' && typeof entry.taskId === 'string'
        ? entry.taskId.trim()
        : ''
      const id = savedId || (text ? toTaskId(kind, text) : '')
      if (id && !seen.has(id)) {
        tasks.push({ id, kind, text })
        seen.add(id)
      }
    }
  }
  return tasks
}

export function getProgressSummary(tasks, completedTaskIds = []) {
  const completed = new Set(completedTaskIds)
  const completedCount = tasks.filter((task) => completed.has(task.id)).length
  return {
    completedCount,
    totalCount: tasks.length,
    completionPercentage: tasks.length ? Math.round((completedCount / tasks.length) * 100) : 0,
  }
}
