import { BackLink } from '@/components/back-to-me'
import { PROFILE_COPY, PRICES_COPY as C } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings } from '@/api/sdk.gen'
import { PackForm } from '../pack-form'

export default async function NewPackPage() {
  await requireProviderPage()
  const settings = await ask(getCoachSettings)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/me/prices" label={settings.offersCoaching ? PROFILE_COPY.lessonsPrices : PROFILE_COPY.hittingPrices} />
      <h1 className="px-1 text-2xl font-bold">{C.newPackTitle}</h1>
      <PackForm pack={null} defaultKind={settings.offersCoaching ? 'private' : 'hitting'} />
    </div>
  )
}
