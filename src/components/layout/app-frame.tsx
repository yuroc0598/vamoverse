import { AppShell } from '@/components/layout/AppShell'
import { SaveTimeZone } from '@/components/time-zone-cookie'
import { ask } from '@/web/ask'
import { getAccount, getCoachSettings, getSignedIn, listPlayers } from '@/api/sdk.gen'
import type { SessionAccount as Actor } from '@/api/types.gen'

type Tab = { key: 'calendar' | 'chat' | 'find' | 'me'; label: string; path: string; badge: number | null }

const tabOf = (t: { key: string; label: string; path: string; badge?: number | null }): Tab | null => {
  if (t.key !== 'calendar' && t.key !== 'chat' && t.key !== 'find' && t.key !== 'me') return null
  return { key: t.key, label: t.label, path: t.path, badge: t.badge ?? null }
}

export async function AppFrame({ actor, children }: { actor: Actor; children: React.ReactNode }) {
  const [me, account, role] = await Promise.all([
    ask(getSignedIn, {}),
    ask(getAccount, {}).catch(() => null),
    actor.providerId
      ? ask(getCoachSettings, {}).then((s) => (s.offersCoaching ? 'Coach' : 'Paid hitter') as string, () => null)
      : ask(listPlayers, {}).then((family) => {
          const own = family.items.find((p) => p.id === actor.playerId)
          const rated = own !== undefined && (own.utrSingles !== null || own.ntrp !== null || own.wtn !== null)
          const hasKids = family.items.some((p) => p.id !== actor.playerId)
          return (rated || !hasKids ? 'Player' : null) as string | null
        }, () => null),
  ])
  const tabs = (me?.tabs ?? []).flatMap((t) => { const tab = tabOf(t); return tab ? [tab] : [] })
  return (
    <AppShell user={{ displayName: actor.displayName, username: actor.username, photoUrl: account?.photoUrl ?? null, role, isAdmin: actor.isAdmin, tabs }}>
      <SaveTimeZone userId={actor.userId} />
      {children}
    </AppShell>
  )
}
