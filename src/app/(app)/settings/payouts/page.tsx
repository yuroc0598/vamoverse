import { redirect } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { Section } from '@/components/page'
import { hubBack } from '@/lib/hub-return'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PackagesManager } from './payouts-forms'

export default async function PayoutsPage({ searchParams }: { searchParams: Promise<{ returned?: string; refresh?: string; from?: string | string[] }> }) {
  const actor = await requireProviderPage()
  const params = await searchParams
  if (params.returned) redirect('/money?returned=1#card')
  if (params.refresh) redirect('/money#card')
  const run = runAs(actor)
  const [settings, packages] = await Promise.all([run('provider.settings', {}), run('packages.list', {})])
  const back = hubBack(params.from)
  return (
    <div className="space-y-4">
      <BackLink href={back.href} label={back.label} />
      <Section title="Packages" description="Sell packages (e.g. 10 private lessons). Packages apply automatically when students book, and a late cancel uses one up.">
        <PackagesManager packages={packages} canSell={settings.chargesEnabled} />
      </Section>
    </div>
  )
}
