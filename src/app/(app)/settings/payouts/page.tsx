import { redirect } from 'next/navigation'
import { Section } from '@/components/page'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PackagesManager } from './payouts-forms'

export default async function PayoutsPage({ searchParams }: { searchParams: Promise<{ returned?: string; refresh?: string }> }) {
  const actor = await requireProviderPage()
  const params = await searchParams
  if (params.returned) redirect('/money?returned=1#card')
  if (params.refresh) redirect('/money#card')
  const run = runAs(actor)
  const [settings, packages] = await Promise.all([run('provider.settings', {}), run('packages.list', {})])
  return (
    <Section title="Packages" description="Sell packages (e.g. 10 private lessons). Packages apply automatically when students book, and a late cancel uses one up.">
      <PackagesManager packages={packages} canSell={settings.chargesEnabled} />
    </Section>
  )
}
