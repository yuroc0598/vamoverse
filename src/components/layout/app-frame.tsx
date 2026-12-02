import { AppShell } from '@/components/layout/AppShell'
import { SaveTimeZone } from '@/components/time-zone-cookie'
import { runAs } from '@/server/commands/run'
import type { Actor } from '@/server/modules/users/accounts'

export async function AppFrame({ actor, children }: { actor: Actor; children: React.ReactNode }) {
  const run = runAs(actor)
  const [me, notifications] = await Promise.all([run('account.me', {}), run('notifications.list', { limit: 1 })])
  const tabs = (me?.tabs ?? []).map((t) => ({ key: t.key, label: t.label, path: t.path, badge: t.badge }))
  return (
    <AppShell user={{ displayName: actor.displayName, isAdmin: actor.isAdmin, unreadNotifications: notifications.unread, tabs }}>
      <SaveTimeZone userId={actor.userId} />
      {children}
    </AppShell>
  )
}
