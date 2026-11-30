import { BrandMark } from '@/components/common/brand-mark'
import { Button } from '@/components/ui/button'
import { ROUTE_PATHS } from '@/constants/route-paths'
import { Link, Outlet } from 'react-router-dom'

export function PublicLayout() {
  return (
    <div className="public-shell relative min-h-screen bg-background text-foreground">
      <div className="public-ambient pointer-events-none fixed inset-0 -z-10" />
      <header className="public-header sticky top-0 z-30 mx-auto flex max-w-[1600px] items-center justify-between border-b border-border/60 px-4 py-4 backdrop-blur-xl sm:px-6 lg:px-10">
        <BrandMark />
        <nav aria-label="Public navigation" className="public-nav flex items-center gap-2 text-xs text-muted-foreground sm:gap-5 sm:text-sm">
          <a href="/#story" className="hidden transition-colors hover:text-foreground sm:inline">How it works</a>
          <Link to={ROUTE_PATHS.LOGIN} className="px-2 py-2 transition-colors hover:text-foreground">Login</Link>
          <Link to={ROUTE_PATHS.INTERVIEW}><Button size="default">Start interview</Button></Link>
        </nav>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  )
}
