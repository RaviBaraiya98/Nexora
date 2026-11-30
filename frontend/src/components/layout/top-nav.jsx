import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Bell, Search } from 'lucide-react'

export function TopNav({ title, subtitle }) {
  return (
    <header className="top-nav mb-7 flex flex-col gap-4 border-b border-border/70 pb-5 md:flex-row md:items-center md:justify-between">
      <div>
        <p className="eyebrow mb-2">Nexora workspace</p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.8rem]">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      <div className="flex items-center gap-3">
        <div className="relative hidden w-64 md:block">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search companies, topics, reports" aria-label="Search" />
        </div>
        <button
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:border-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-label="Notifications"
        >
          <Bell size={16} />
        </button>
        <Badge className="top-nav-status border-accent/20 bg-accent/10 text-accent">
          <span className="mr-2 h-1.5 w-1.5 rounded-full bg-positive" />
          AI Sync Active
        </Badge>
      </div>
    </header>
  )
}
