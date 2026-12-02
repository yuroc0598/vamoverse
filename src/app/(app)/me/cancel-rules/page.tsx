import { BackToMe } from '@/components/back-to-me'
import { ME_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CancelRulesForm } from './cancel-rules-form'

export default async function CancelRulesPage() {
  const actor = await requireProviderPage()
  const s = await runAs(actor)('provider.settings', {})
  return (
    <div className="mx-auto max-w-md space-y-5">
      <BackToMe />
      <h1 className="px-1 text-2xl font-bold">{ME_COPY.cancelRules}</h1>
      <div className="rounded-2xl border bg-white p-5">
        <CancelRulesForm rules={{ cancelWindowHours: s.cancelWindowHours, lateCancelFeePct: s.lateCancelFeePct, noShowFeePct: s.noShowFeePct }} />
      </div>
    </div>
  )
}
