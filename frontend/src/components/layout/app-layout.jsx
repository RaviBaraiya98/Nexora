import { BrandMark } from '@/components/common/brand-mark'
import { SidebarNav } from '@/components/layout/sidebar-nav'
import { Outlet } from 'react-router-dom'

export function AppLayout() {
  return (
    <div className="app-shell relative min-h-screen bg-background text-foreground">
      <div className="app-ambient pointer-events-none fixed inset-0 -z-10" />
      <div className="app-frame mx-auto grid min-h-screen max-w-[1600px] grid-cols-1 gap-5 px-4 py-4 sm:px-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:gap-8 lg:px-8 lg:py-7">
        <aside className="app-sidebar rounded-2xl border border-border/70 bg-card/70 p-4 backdrop-blur-xl lg:sticky lg:top-7 lg:h-[calc(100vh-3.5rem)]">
          <div className="app-sidebar-brand mb-5">
            <BrandMark />
            <p className="mt-3 hidden text-xs leading-5 text-muted-foreground lg:block">
              A clearer path from practice to progress.
            </p>
          </div>
          <SidebarNav />
        </aside>
        <main className="app-main min-w-0 py-2 sm:py-3 lg:py-1">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
