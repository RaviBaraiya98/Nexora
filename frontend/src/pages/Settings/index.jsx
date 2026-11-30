import { TopNav } from '@/components/layout/top-nav'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTheme } from '@/context/theme-context'
import { usePageTitle } from '@/hooks/use-page-title'
import { BellRing, Check, Moon, Sun } from 'lucide-react'
import { useState } from 'react'

const EMAIL_ALERTS_STORAGE_KEY = 'nexora.settings.email-interview-alerts'

function readEmailAlertsPreference() {
  return window.localStorage.getItem(EMAIL_ALERTS_STORAGE_KEY) !== 'false'
}

export function SettingsPage() {
  usePageTitle('Settings')
  const { theme, toggleTheme } = useTheme()
  const [mailUpdates, setMailUpdates] = useState(readEmailAlertsPreference)
  const [preferencesSaved, setPreferencesSaved] = useState(false)

  function toggleMailUpdates() {
    setMailUpdates((enabled) => !enabled)
    setPreferencesSaved(false)
  }

  function savePreferences() {
    window.localStorage.setItem(EMAIL_ALERTS_STORAGE_KEY, String(mailUpdates))
    setPreferencesSaved(true)
  }

  return (
    <div className="settings-page page-view">
      <TopNav title="Workspace Settings" subtitle="Tune your experience, preferences, and notification rules" />

      <div className="settings-intro mb-6 rounded-3xl border border-border/70 bg-card/35 p-5 sm:p-7">
        <p className="eyebrow">Workspace controls / preferences</p>
        <h2 className="mt-3 max-w-2xl font-display text-3xl text-foreground">Make your workspace feel like yours.</h2>
        <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Choose a comfortable appearance and manage the alerts you want to receive.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-border/60">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                {theme === 'dark' ? <Moon size={18} /> : <Sun size={18} />}
              </span>
              <div><CardTitle>Appearance</CardTitle><p className="mt-1 text-xs text-muted-foreground">Adjust the workspace theme.</p></div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-5">
            <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted/35 p-4">
              <div><p className="text-sm font-medium text-foreground">Dark appearance</p><p className="mt-1 text-xs text-muted-foreground">Current theme: <span className="capitalize">{theme}</span></p></div>
              <button
                type="button"
                role="switch"
                aria-checked={theme === 'dark'}
                aria-label="Dark appearance"
                onClick={toggleTheme}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${theme === 'dark' ? 'bg-accent' : 'border border-border bg-muted'}`}
              >
                <span aria-hidden="true" className={`pointer-events-none h-4 w-4 rounded-full bg-white shadow transition-transform ${theme === 'dark' ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-border/60">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent-2/20 bg-accent-2/10 text-accent-2">
                <BellRing size={18} />
              </span>
              <div><CardTitle>Notifications</CardTitle><p className="mt-1 text-xs text-muted-foreground">Choose which updates to keep enabled.</p></div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-5 text-sm text-muted-foreground">
            <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted/35 p-4">
              <div><p className="text-sm font-medium text-foreground">Email interview alerts</p><p className="mt-1 text-xs text-muted-foreground">Remember this preference on this device.</p></div>
              <button
                type="button"
                role="switch"
                aria-checked={mailUpdates}
                aria-label="Email Interview Alerts"
                onClick={toggleMailUpdates}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ${mailUpdates ? 'bg-accent' : 'border border-border bg-muted'}`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none h-4 w-4 rounded-full bg-white shadow transition-transform ${mailUpdates ? 'translate-x-6' : 'translate-x-1'}`}
                />
              </button>
            </div>
            <div className="flex items-center gap-3">
              <Button variant="outline" type="button" onClick={savePreferences}>Save preferences</Button>
              {preferencesSaved ? <span role="status" className="inline-flex items-center gap-1.5 text-xs text-positive"><Check size={14} /> Saved on this device.</span> : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
