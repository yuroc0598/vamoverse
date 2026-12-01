import { AppShell } from '@/components/layout/AppShell'
import { SaveTimeZone } from '@/components/time-zone-cookie'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireOnboarded()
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
