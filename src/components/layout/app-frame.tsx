import { AppShell } from '@/components/layout/AppShell'
import { SaveTimeZone } from '@/components/time-zone-cookie'
import { runAs } from '@/server/commands/run'
import type { Actor } from '@/server/modules/users/accounts'

export async function AppFrame({ actor, children }: { actor: Actor; children: React.ReactNode }) {
  const run = runAs(actor)
  const nav = actor.providerId ? await run('coach.nav', {}) : null
  const unread = nav ? nav.unreadNotifications : (await run('notifications.list', { limit: 1 })).unread
  return (
    <AppShell user={{ displayName: actor.displayName, isProvider: Boolean(actor.providerId), isAdmin: actor.isAdmin, unreadNotifications: unread, coachNav: nav ?? undefined }}>
      <SaveTimeZone userId={actor.userId} />
      {children}
    </AppShell>
  )
}
