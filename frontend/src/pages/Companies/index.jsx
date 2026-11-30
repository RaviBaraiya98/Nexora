import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { TopNav } from '@/components/layout/top-nav'
import { usePageTitle } from '@/hooks/use-page-title'
import { ArrowRight, Building2, Search, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { buildCompanySearchUrl, isValidCompanyName } from './company-intelligence'

export function CompaniesPage() {
  usePageTitle('Company Intelligence')
  const navigate = useNavigate()
  const [company, setCompany] = useState('')
  const [role, setRole] = useState('')
  const [error, setError] = useState('')

  const suggestion = company.trim()

  function search(event) {
    event.preventDefault()
    if (!suggestion) {
      setError('Enter a company name to continue.')
      return
    }

    if (!isValidCompanyName(suggestion)) {
      setError('Enter a company name using letters and common punctuation.')
      return
    }

    const destination = buildCompanySearchUrl(suggestion, role)
    if (!destination) {
      setError('Enter a company name using letters or numbers.')
      return
    }
    setError('')
    navigate(destination)
  }

  return (
    <div className="companies-page page-view space-y-8">
      <TopNav
        title="Company Intelligence"
        subtitle="Build a focused preparation brief for any company and role"
      />

      <section className="company-hero hero-panel relative overflow-hidden rounded-3xl border border-border bg-card/85 p-6 shadow-[0_24px_70px_rgba(0,0,0,0.2)] sm:p-10">
        <div className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative max-w-3xl">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs text-accent">
            <Sparkles size={14} />
            Company preparation, built around you
          </div>
          <p className="eyebrow">Company intelligence hub</p>
          <h1 className="mt-4 max-w-2xl text-4xl leading-[1.08] text-foreground sm:text-5xl">
            Get ready for the company you have in mind.
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-7 text-muted-foreground">
            Search any organization—not just a preset list. Explore available company research, plan your prep, and launch a focused mock interview.
          </p>

          <form onSubmit={search} className="mt-8 space-y-4">
            <div className="grid gap-4 sm:grid-cols-[1.3fr_1fr]">
              <div>
                <label htmlFor="company-search" className="eyebrow">Company name</label>
                <div className="relative mt-2">
                  <Building2 size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="company-search"
                    className="h-12 pl-11"
                    value={company}
                    onChange={(event) => { setCompany(event.target.value); setError('') }}
                    placeholder="e.g. Acme Robotics"
                    autoComplete="organization"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'company-search-error' : undefined}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="role-search" className="eyebrow">Target role <span className="normal-case tracking-normal">(optional)</span></label>
                <Input
                  id="role-search"
                  className="mt-2 h-12"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  placeholder="e.g. Product Designer"
                  autoComplete="organization-title"
                />
              </div>
            </div>

            {suggestion ? (
              <button
                type="button"
                onClick={search}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-border bg-muted/40 px-4 py-3 text-left transition-colors hover:border-accent/50"
                aria-label={`Search suggestion: ${suggestion}`}
              >
                <span>
                  <span className="eyebrow block">Search suggestion · based on your input</span>
                  <span className="mt-1 block text-sm font-medium text-foreground">{suggestion}</span>
                </span>
                <ArrowRight size={17} className="shrink-0 text-accent" />
              </button>
            ) : null}

            {error ? <p id="company-search-error" role="alert" className="text-sm text-red-300">{error}</p> : null}
            <Button type="submit" size="lg" className="w-full sm:w-auto">
              <Search size={16} className="mr-2" />
              Build company brief
              <ArrowRight size={16} className="ml-3" />
            </Button>
          </form>

          <div className="mt-8 border-t border-border/70 pt-5">
            <p className="eyebrow">Example searches · not a complete directory</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['Google', 'Microsoft', 'Amazon', 'TCS', 'Infosys', 'Accenture', 'Flipkart', 'Stripe'].map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => { setCompany(name); setError('') }}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-accent/50 hover:text-foreground"
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        {[
          ['01', 'Research the organization', 'Review available company context and source links.'],
          ['02', 'Create a preparation roadmap', 'Track topics and resources as you work through them.'],
          ['03', 'Practice with intent', 'Carry your company, role, and roadmap into a mock interview.'],
        ].map(([number, title, description]) => (
          <Card key={number}>
            <CardHeader className="pb-3">
              <Badge className="font-data text-accent">{number}</Badge>
            </CardHeader>
            <CardContent>
              <CardTitle>{title}</CardTitle>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
