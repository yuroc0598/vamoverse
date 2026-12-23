import { AppShell } from '@/components/layout/AppShell'
import { SaveTimeZone } from '@/components/time-zone-cookie'
import { ask } from '@/web/ask'
import { getSignedIn } from '@/api/sdk.gen'
import type { SessionAccount as Actor } from '@/api/types.gen'

type Tab = { key: 'calendar' | 'chat' | 'find' | 'me'; label: string; path: string; badge: number | null }

const tabOf = (t: { key: string; label: string; path: string; badge?: number | null }): Tab | null => {
  if (t.key !== 'calendar' && t.key !== 'chat' && t.key !== 'find' && t.key !== 'me') return null
  return { key: t.key, label: t.label, path: t.path, badge: t.badge ?? null }
}

export async function AppFrame({ actor, children }: { actor: Actor; children: React.ReactNode }) {
  const me = await ask(getSignedIn, {})
  const tabs = (me?.tabs ?? []).flatMap((t) => { const tab = tabOf(t); return tab ? [tab] : [] })
  return (
    <AppShell user={{ displayName: actor.displayName, isAdmin: actor.isAdmin, tabs }}>
      <SaveTimeZone userId={actor.userId} />
      {children}
    </AppShell>
  )
}
