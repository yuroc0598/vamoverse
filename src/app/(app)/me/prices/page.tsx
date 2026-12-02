import { BackToMe } from '@/components/back-to-me'
import { ME_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PricesForm } from './prices-form'

export default async function PricesPage() {
  const actor = await requireProviderPage()
  const s = await runAs(actor)('provider.settings', {})
  return (
    <div className="mx-auto max-w-md space-y-5">
      <BackToMe />
      <h1 className="px-1 text-2xl font-bold">{ME_COPY.prices}</h1>
      <div className="rounded-2xl border bg-white p-5">
        <PricesForm coaching={s.offersCoaching} hitting={s.offersHitting}
          rates={{ ratePrivateCents: s.ratePrivateCents, rateSemiPrivateCents: s.rateSemiPrivateCents, rateGroupCents: s.rateGroupCents, rateHittingCents: s.rateHittingCents }} />
      </div>
    </div>
  )
}
