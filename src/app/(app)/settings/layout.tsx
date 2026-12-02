import { PageHeader } from '@/components/page'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { SettingsNav } from './settings-nav'

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireOnboarded()
  const hasKids = (await runAs(actor)('family.list', {})).some((p) => p.guardianUserId)
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" />
      <SettingsNav isProvider={Boolean(actor.providerId)} hasKids={hasKids} />
      <div className="space-y-6">{children}</div>
    </div>
  )
}
