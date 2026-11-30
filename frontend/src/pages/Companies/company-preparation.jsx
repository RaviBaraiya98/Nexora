import { TopNav } from '@/components/layout/top-nav'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { usePageTitle } from '@/hooks/use-page-title'
import { companyResearchService } from '@/services/company-research-service'
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  formatCompanySlug,
  getProgressSummary,
  getResearchStatusLabel,
  getResearchTasks,
  getSourceTypeLabel,
} from './company-intelligence'

const SECTIONS = [
  {
    key: 'overview',
    title: 'Company overview',
    aliases: ['companyOverview', 'summary'],
    guidance: 'For a general overview, review the organization’s official About and Careers pages, products, customers, and recent announcements.',
  },
  {
    key: 'process',
    title: 'Interview process',
    aliases: ['interviewProcess', 'hiringProcess', 'process', 'rounds'],
    guidance: 'Interview formats vary by team and role. Confirm the current stages with the recruiter and prepare examples that demonstrate the role’s core skills.',
  },
  {
    key: 'roleTechnicalTopics',
    title: 'Role-specific technical topics',
    aliases: ['technicalTopics'],
    guidance: 'Review the role description and refresh the technical foundations that match its responsibilities.',
  },
  {
    key: 'dsaPreparation',
    title: 'DSA and coding preparation',
    aliases: ['codingPreparation', 'dsa'],
    guidance: 'Practice core data structures, algorithms, complexity analysis, and explaining your approach.',
  },
  {
    key: 'roadmap',
    title: 'Company-specific preparation roadmap',
    aliases: ['preparationRoadmap', 'topics'],
    guidance: 'Start with the role requirements, then prioritize fundamentals, role-relevant practice, and clear communication of your decisions.',
  },
  {
    key: 'weeklyPlan',
    title: 'Week-by-week preparation',
    aliases: ['weekly_plan'],
    guidance: 'Set a realistic weekly focus, schedule deliberate practice, and review what you can explain confidently.',
  },
  {
    key: 'questions',
    title: 'Practice questions',
    aliases: ['sampleQuestions', 'practiceQuestions'],
    guidance: 'Use role-relevant practice prompts to explain your approach, assumptions, trade-offs, and how you would validate a solution.',
  },
  {
    key: 'resources',
    title: 'Resources',
    aliases: ['resourceLinks'],
    guidance: 'Begin with current official company and product documentation. Verify dates and details before relying on third-party material.',
  },
  {
    key: 'behavioral',
    title: 'Behavioral preparation',
    aliases: ['behavioralPrep', 'behavioralQuestions', 'behavioral', 'culture'],
    guidance: 'Prepare concise examples about collaboration, ownership, learning, and a difficult decision. Keep each example grounded in your own experience.',
  },
  {
    key: 'mockInterviewRecommendations',
    title: 'Nexora mock interview recommendations',
    aliases: ['mockInterview'],
    guidance: 'Use a mock interview to practice explaining your reasoning, trade-offs, and communication under time pressure.',
  },
]

function findSectionValue(result, section) {
  if (section.key === 'overview' && typeof result === 'string') return result
  for (const key of [section.key, ...section.aliases]) {
    if (result?.sections?.[key] !== undefined && result?.sections?.[key] !== null && result.sections[key] !== '') return result.sections[key]
    if (result?.[key] !== undefined && result?.[key] !== null && result[key] !== '') return result[key]
  }
  return null
}

function displayLabel(value) {
  return String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function getEvidenceLabel(value) {
  return {
    official: 'Official source',
    official_candidate: 'Potential official source · snippet only',
    candidate_report: 'Candidate-reported · snippet only',
    third_party: 'Third-party source · snippet only',
    educational: 'Learning source · snippet only',
    snippet_only: 'Search snippet · not independently verified',
    general_guidance: 'General guidance',
    official_sample: 'Official sample question',
    reported_interview: 'Reported interview question',
    generated_practice: 'Generated practice',
  }[value] || displayLabel(value)
}

function SourceLinks({ urls }) {
  const safeUrls = Array.isArray(urls)
    ? urls.filter((url) => typeof url === 'string' && /^https:\/\//i.test(url))
    : []
  if (!safeUrls.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
      <span className="eyebrow">Sources</span>
      {safeUrls.map((url) => {
        let label = url
        try {
          label = new URL(url).hostname.replace(/^www\./, '')
        } catch {
          label = 'Source'
        }
        return (
          <a
            key={url}
            className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {label} <ExternalLink size={12} />
          </a>
        )
      })}
    </div>
  )
}

function ResearchValue({ value }) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string' || typeof value === 'number') {
    return <p className="whitespace-pre-line text-sm leading-7 text-muted-foreground">{String(value)}</p>
  }
  if (Array.isArray(value)) {
    const items = value.filter((item) => item !== null && item !== undefined && item !== '')
    if (!items.length) return null
    return (
      <ul className="space-y-3">
        {items.map((item, index) => (
          <li key={`${typeof item === 'object' ? item?.title || item?.topic || '' : item}-${index}`} className="border-l border-accent/40 pl-4">
            <ResearchValue value={item} />
          </li>
        ))}
      </ul>
    )
  }
  if (typeof value === 'object') {
    const url = value.url || value.href
    const title = value.title || value.name || value.topic || value.label || value.stage || value.question || value.focus
    const description = value.description
      || value.summary
      || value.details
      || value.text
      || value.rationale
      || value.evaluation
      || value.guidance
      || value.relevance
    const sourceUrls = Array.isArray(value.sourceUrls) ? value.sourceUrls : []
    const evidenceType = value.evidenceType || value.kind
    const ignored = /^(expected[_-]?answer|reference[_-]?answer|answer(?:[_-]?(?:key|text|content))?|ideal[_-]?answer|solution)$/i
    const entries = Object.entries(value).filter(([key, item]) => (
      !ignored.test(key)
      && ![
        'title', 'name', 'topic', 'label', 'stage', 'question', 'focus',
        'description', 'summary', 'details', 'text', 'rationale', 'evaluation', 'guidance', 'relevance',
        'url', 'href', 'sourceUrls', 'taskId', 'evidenceType', 'verificationStatus', 'kind',
      ].includes(key)
      && item !== null
      && item !== undefined
      && item !== ''
    ))
    if (!entries.length && !sourceUrls.length && !evidenceType) return null
    return (
      <div className="space-y-2">
        {title ? <p className="font-medium text-foreground">{title}</p> : null}
        {evidenceType ? <Badge className="text-xs">{getEvidenceLabel(evidenceType)}</Badge> : null}
        {description ? <ResearchValue value={description} /> : null}
        {url && /^https?:\/\//i.test(url) ? (
          <a className="inline-flex items-center gap-1 text-sm text-accent hover:underline" href={url} target="_blank" rel="noreferrer">
            Open resource <ExternalLink size={13} />
          </a>
        ) : null}
        {entries.map(([key, item]) => (
          <div key={key}>
            <p className="eyebrow mb-1">{displayLabel(key)}</p>
            <ResearchValue value={item} />
          </div>
        ))}
        <SourceLinks urls={sourceUrls} />
      </div>
    )
  }
  return null
}

function GeneralGuidance({ guidance }) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-4">
      <p className="mb-2 inline-flex items-center gap-2 text-xs font-medium text-accent">
        <Sparkles size={14} /> General guidance · not company-specific
      </p>
      <p className="text-sm leading-6 text-muted-foreground">{guidance}</p>
    </div>
  )
}

function ResearchSection({ section, result, tasks, completedTaskIds, onToggle, progressSaving }) {
  const value = findSectionValue(result, section)
  const sectionTasks = tasks.filter((task) => task.kind === (section.key === 'resources' ? 'resource' : 'topic') && (
    section.key === 'resources' || section.key === 'roadmap'
  ))
  return (
    <Card>
      <CardHeader>
        <CardTitle>{section.title}</CardTitle>
        {value ? <Badge className="text-positive">Research available</Badge> : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {value ? <ResearchValue value={value} /> : <GeneralGuidance guidance={section.guidance} />}
        {sectionTasks.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-4">
            <p className="eyebrow">Preparation checklist</p>
            {sectionTasks.map((task) => (
              <label key={task.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/70 bg-muted/30 p-3 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-[var(--accent)]"
                  checked={completedTaskIds.includes(task.id)}
                  disabled={progressSaving}
                  onChange={() => onToggle(task.id)}
                  aria-label={`Mark ${task.text} as ${completedTaskIds.includes(task.id) ? 'not completed' : 'completed'}`}
                />
                <span>{task.text}</span>
              </label>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function formatResearchDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

function researchErrorMessage(reason) {
  return {
    company_evidence_unavailable: 'Search results did not provide enough company-specific evidence. General role guidance is still available.',
    web_search_partial: 'Some search categories were unavailable, so this brief may be incomplete.',
    web_search_not_configured: 'Company research search is not configured on this server. Please contact the administrator.',
    web_search_authentication_failed: 'Company research search could not authenticate. Please contact the administrator.',
    web_search_rate_limited: 'The search service is limiting requests or its monthly free credits may be exhausted. Try again later.',
    web_search_quota_exceeded: 'The search service has no free credits remaining. Please try again after its monthly reset.',
    web_search_access_denied: 'The search service denied access to this request. Please contact the administrator.',
    web_search_invalid_request: 'The search request could not be processed. Please try again later.',
    web_search_endpoint_not_found: 'The search service is misconfigured. Please contact the administrator.',
    web_search_invalid_response: 'The search service returned an invalid response. Please try again later.',
    web_search_timeout: 'Web search took too long to respond. Try again later.',
    web_search_provider_error: 'The web-search provider is temporarily unavailable.',
    web_search_unavailable: 'The web-search provider could not be reached.',
    gemini_not_configured: 'Company research summarization is not configured on the server.',
    gemini_rate_limited: 'Research summarization is temporarily rate-limited. Try again later.',
    gemini_authentication_failed: 'Research summarization credentials could not be verified. Please contact support.',
    gemini_access_denied: 'Research summarization is not available to the configured API project.',
    gemini_model_not_found: 'The configured research summarization model is not available to this API project.',
    gemini_invalid_request: 'The research summary could not be generated. Please try again later.',
    gemini_timeout: 'Research summarization took too long to complete.',
    gemini_provider_error: 'Research summarization is temporarily unavailable.',
    research_invalid_response: 'The research response could not be validated. Please refresh to try again.',
    research_failed: 'Research could not be completed. Please try again later.',
  }[reason] || 'Some research details could not be loaded.'
}

function apiErrorMessage(error, fallback) {
  if (error?.status === 401 || error?.status === 403) {
    return 'Your session may have expired. Sign in again to continue.'
  }
  if (error?.status === 429) {
    return 'Research requests are temporarily limited. Try again later.'
  }
  if (error?.status === 503) {
    if (error.message?.includes('TAVILY_API_KEY')) {
      return researchErrorMessage('web_search_not_configured')
    }
    if (error.message?.includes('GEMINI_API_KEY')) {
      return researchErrorMessage('gemini_not_configured')
    }
    return 'Company research is currently unavailable. Please try again later.'
  }
  return fallback
}

export function CompanyPreparationPage() {
  const { companySlug = '' } = useParams()
  const [searchParams] = useSearchParams()
  const companyQuery = searchParams.get('company')?.trim() || ''
  const company = companyQuery || formatCompanySlug(companySlug) || 'Company'
  const role = searchParams.get('role')?.trim() || ''
  const requestedRole = role || 'Software Engineer'
  const [research, setResearch] = useState(null)
  const [cachedResearch, setCachedResearch] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [progressError, setProgressError] = useState('')
  const [completedTaskIds, setCompletedTaskIds] = useState([])
  const [progressSaving, setProgressSaving] = useState(false)
  const tasks = useMemo(() => getResearchTasks(research?.result), [research?.result])
  const progress = useMemo(() => getProgressSummary(tasks, completedTaskIds), [tasks, completedTaskIds])

  usePageTitle(`${company} preparation`)

  const loadProgress = useCallback(async (targetRole = requestedRole) => {
    try {
      const response = await companyResearchService.getProgress(companySlug, targetRole)
      setCompletedTaskIds(Array.isArray(response.completedTaskIds) ? response.completedTaskIds : [])
      setProgressError('')
    } catch (loadError) {
      setProgressError(apiErrorMessage(loadError, 'Preparation progress could not be loaded.'))
    }
  }, [companySlug, requestedRole])

  const loadResearch = useCallback(async () => {
    if (!companySlug) {
      setError('This company link is missing a company identifier. Return to Company Intelligence and search again.')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      let response
      try {
        response = await companyResearchService.get(companySlug, requestedRole)
        setCachedResearch(true)
      } catch (requestError) {
        if (requestError.status !== 404) throw requestError
        if (!companyQuery) {
          setError('This link is missing the company name. Return to Company Intelligence and search again.')
          return
        }
        response = await companyResearchService.search(company, requestedRole)
        setCachedResearch(false)
      }
      setResearch(response.research || null)
      await loadProgress(response.research?.role || requestedRole)
    } catch (requestError) {
      setError(apiErrorMessage(requestError, 'Company research could not be loaded.'))
      setResearch(null)
    } finally {
      setLoading(false)
    }
  }, [company, companyQuery, companySlug, loadProgress, requestedRole])

  useEffect(() => {
    setResearch(null)
    setCompletedTaskIds([])
    loadResearch()
  }, [loadResearch])

  useEffect(() => {
    if (research?.status !== 'researching') return undefined
    const timer = window.setInterval(async () => {
      try {
        const response = await companyResearchService.get(companySlug, research?.role || requestedRole)
        if (response.research) {
          setResearch(response.research)
          if (response.research.status !== 'researching') {
            await loadProgress(response.research.role || requestedRole)
          }
        }
      } catch (pollError) {
        if (pollError.status !== 404) {
          setError(apiErrorMessage(pollError, 'Research status could not be checked.'))
        }
      }
    }, 3500)
    return () => window.clearInterval(timer)
  }, [companySlug, loadProgress, research?.role, research?.status, requestedRole])

  async function refreshResearch() {
    setRefreshing(true)
    setError('')
    try {
      const response = await companyResearchService.refresh(
        companySlug,
        research?.companyName || company,
        research?.role || requestedRole,
      )
      setCachedResearch(false)
      setResearch(response.research || null)
      await loadProgress(response.research?.role || research?.role || requestedRole)
    } catch (requestError) {
      setError(apiErrorMessage(requestError, 'Research could not be refreshed.'))
    } finally {
      setRefreshing(false)
    }
  }

  async function toggleTask(taskId) {
    const nextIds = completedTaskIds.includes(taskId)
      ? completedTaskIds.filter((id) => id !== taskId)
      : [...completedTaskIds, taskId]
    const previousIds = completedTaskIds
    setCompletedTaskIds(nextIds)
    setProgressSaving(true)
    setProgressError('')
    try {
      const response = await companyResearchService.updateProgress(
        companySlug,
        research?.role || requestedRole,
        nextIds,
      )
      setCompletedTaskIds(Array.isArray(response.completedTaskIds) ? response.completedTaskIds : nextIds)
    } catch (requestError) {
      setCompletedTaskIds(previousIds)
      setProgressError(apiErrorMessage(requestError, 'Your preparation progress could not be saved.'))
    } finally {
      setProgressSaving(false)
    }
  }

  const roadmap = tasks.filter((task) => task.kind === 'topic').map((task) => task.text).slice(0, 20)
  const interviewRole = research?.role || requestedRole
  const interviewQuery = new URLSearchParams({ company: research?.companyName || company, role: interviewRole })
  if (roadmap.length) {
    interviewQuery.set('topics', roadmap.join(', '))
  }
  const interviewUrl = `/interview?${interviewQuery.toString()}`
  const status = research?.status
  const researching = status === 'researching'
  const isStale = status === 'stale'

  return (
    <div className="company-preparation-page page-view space-y-6">
      <TopNav title="Company Preparation" subtitle={`${research?.companyName || company} · ${research?.role || requestedRole}`} />
      <Link to="/companies" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft size={15} /> Back to company search
      </Link>

      <section className="overflow-hidden rounded-3xl border border-border bg-card/90">
        <div className="flex flex-col gap-6 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <p className="eyebrow">Company intelligence brief</p>
            <h1 className="mt-3 text-4xl leading-tight text-foreground">{research?.companyName || company}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{research?.role || requestedRole} · tailored company research and interview preparation</p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Badge className={researching ? 'text-accent' : status === 'completed' ? 'text-positive' : 'text-muted-foreground'}>
                {researching ? <LoaderCircle size={13} className="mr-1.5 animate-spin" /> : null}
                {getResearchStatusLabel(status)}
              </Badge>
              {research?.researchedAt ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 size={13} /> Updated {formatResearchDate(research.researchedAt)}</span> : null}
              {cachedResearch ? <Badge className="text-muted-foreground">Saved brief</Badge> : null}
              {research?.expiresAt ? <span className="text-xs text-muted-foreground">· Expires {formatResearchDate(research.expiresAt)}</span> : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to={interviewUrl} className={buttonVariants({ size: 'lg' })}>
                <Sparkles size={16} className="mr-2" />
                Start company-specific mock interview
                <ArrowUpRight size={16} className="ml-2" />
            </Link>
            <Button variant="outline" onClick={refreshResearch} disabled={refreshing || researching}>
              <RefreshCw size={15} className={`mr-2 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh research'}
            </Button>
          </div>
        </div>
        {research?.errorReason ? (
          <div className="flex items-start gap-2 border-t border-border bg-muted/40 px-6 py-3 text-sm text-muted-foreground sm:px-8">
            <CircleAlert size={16} className="mt-0.5 shrink-0 text-accent" />
            <span>{researchErrorMessage(research.errorReason)}</span>
          </div>
        ) : null}
        {isStale ? <div className="border-t border-border px-6 py-3 text-sm text-accent sm:px-8">This cached brief may be out of date. Refresh it for a new research run.</div> : null}
      </section>

      {error ? (
        <Card className="border-red-400/30">
          <CardContent className="flex flex-col items-start gap-4 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p role="alert" className="text-sm text-muted-foreground">{error}</p>
            <Button variant="outline" onClick={loadResearch} disabled={loading}>
              <RefreshCw size={14} className="mr-2" /> Try again
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {loading ? (
        <Card>
          <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
            <LoaderCircle size={18} className="animate-spin text-accent" />
            Checking saved research and preparing your company brief…
          </CardContent>
        </Card>
      ) : null}

      {!loading && !error && researching ? (
        <Card>
          <CardContent className="flex items-start gap-3 py-6">
            <LoaderCircle size={19} className="mt-0.5 animate-spin text-accent" />
            <div>
              <p className="font-medium text-foreground">Research is underway</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">This page checks for updates automatically. You can leave and return later to reload the saved brief.</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {!loading && !error && status === 'failed' ? (
        <Card>
          <CardContent className="flex items-start justify-between gap-4 py-6">
            <div>
              <p className="font-medium text-foreground">Company-specific research is unavailable</p>
              <p className="mt-1 text-sm text-muted-foreground">General preparation guidance remains available below. You can retry the research when ready.</p>
            </div>
            <Button variant="outline" onClick={refreshResearch} disabled={refreshing}>Retry research</Button>
          </CardContent>
        </Card>
      ) : null}

      {research?.status && research.status !== 'failed' && research.result ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="grid gap-4 md:grid-cols-2">
            {SECTIONS.map((section) => (
              <ResearchSection
                key={section.key}
                section={section}
                result={research.result}
                tasks={tasks}
                completedTaskIds={completedTaskIds}
                onToggle={toggleTask}
                progressSaving={progressSaving}
              />
            ))}
          </div>
          <aside className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Your preparation</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-end justify-between">
                  <span className="text-sm text-muted-foreground">Topics and resources complete</span>
                  <span className="font-data text-xl text-accent">{progress.completionPercentage}%</span>
                </div>
                <Progress value={progress.completionPercentage} />
                <p className="text-xs text-muted-foreground">{progress.completedCount} of {progress.totalCount} checklist items complete</p>
                {progressError ? <p role="alert" className="text-xs text-red-300">{progressError}</p> : null}
                {progressSaving ? <p className="text-xs text-muted-foreground">Saving progress…</p> : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>Research sources</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {Array.isArray(research.sources) && research.sources.length ? research.sources.map((source, index) => (
                  <div key={`${source.url || source.title || 'source'}-${index}`} className="border-b border-border/70 pb-3 last:border-0 last:pb-0">
                    <Badge className="mb-2 text-xs">{getSourceTypeLabel(source)}</Badge>
                    {source.category ? <p className="mb-1 text-xs text-muted-foreground">{displayLabel(source.category)}</p> : null}
                    {source.url && /^https?:\/\//i.test(source.url) ? (
                      <a className="group flex items-start justify-between gap-2 text-sm text-foreground hover:text-accent" href={source.url} target="_blank" rel="noreferrer">
                        <span>{source.title || source.name || source.url}</span>
                        <ExternalLink size={13} className="mt-0.5 shrink-0" />
                      </a>
                    ) : <p className="text-sm text-muted-foreground">{source.title || source.name || 'Source details unavailable'}</p>}
                    {source.publicationDate ? <p className="mt-1 text-xs text-muted-foreground">Published {formatResearchDate(source.publicationDate)}</p> : null}
                    {source.snippet ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{source.snippet}</p> : null}
                    {source.retrievedAt ? <p className="mt-1 text-xs text-muted-foreground">Search snippet retrieved {formatResearchDate(source.retrievedAt)} · not independently verified</p> : null}
                    {Array.isArray(source.claims) ? source.claims.slice(0, 2).map((claim) => (
                      <p key={claim} className="mt-2 border-l border-accent/40 pl-3 text-xs leading-5 text-muted-foreground">“{claim}”</p>
                    )) : null}
                  </div>
                )) : <p className="text-sm leading-6 text-muted-foreground">No source links were returned with this brief. Use the general guidance while company evidence is unavailable.</p>}
              </CardContent>
            </Card>
          </aside>
        </div>
      ) : null}

      {!loading && !error && (!research?.result || status === 'failed') ? (
        <div className="grid gap-4 md:grid-cols-2">
          {SECTIONS.map((section) => (
            <Card key={section.key}>
              <CardHeader><CardTitle>{section.title}</CardTitle></CardHeader>
              <CardContent><GeneralGuidance guidance={section.guidance} /></CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {!loading && (!research?.result || status === 'failed') && Array.isArray(research?.sources) && research.sources.length ? (
        <Card>
          <CardHeader><CardTitle>Research sources</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {research.sources.map((source, index) => (
              <div key={`${source.url || source.title || 'source'}-${index}`} className="rounded-xl border border-border/70 bg-muted/30 p-4">
                <Badge className="mb-2 text-xs">{getSourceTypeLabel(source)}</Badge>
                {source.category ? <p className="mb-1 text-xs text-muted-foreground">{displayLabel(source.category)}</p> : null}
                {source.url && /^https?:\/\//i.test(source.url) ? (
                  <a className="flex items-start justify-between gap-2 text-sm text-foreground hover:text-accent" href={source.url} target="_blank" rel="noreferrer">
                    <span>{source.title || source.name || source.url}</span>
                    <ExternalLink size={13} className="mt-0.5 shrink-0" />
                  </a>
                ) : <p className="text-sm text-muted-foreground">{source.title || source.name || 'Source details unavailable'}</p>}
                {source.publicationDate ? <p className="mt-1 text-xs text-muted-foreground">Published {formatResearchDate(source.publicationDate)}</p> : null}
                {source.snippet ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{source.snippet}</p> : null}
                {source.retrievedAt ? <p className="mt-1 text-xs text-muted-foreground">Search snippet retrieved {formatResearchDate(source.retrievedAt)} · not independently verified</p> : null}
                {Array.isArray(source.claims) ? source.claims.slice(0, 2).map((claim) => (
                  <p key={claim} className="mt-2 border-l border-accent/40 pl-3 text-xs leading-5 text-muted-foreground">“{claim}”</p>
                )) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {research?.result && research.status !== 'researching' && research.status !== 'failed' && !tasks.length ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <CheckCircle2 size={14} className="text-positive" />
          No roadmap topics or resources were included in this research brief.
        </div>
      ) : null}
    </div>
  )
}
