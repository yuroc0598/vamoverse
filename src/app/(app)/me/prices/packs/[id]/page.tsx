import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { PROFILE_COPY, PRICES_COPY as C } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings, listPackages } from '@/api/sdk.gen'
import { PackForm, type PackKind } from '../pack-form'

export default async function EditPackPage({ params }: { params: Promise<{ id: string }> }) {
  await requireProviderPage()
  const { id } = await params
  const [settings, packs] = await Promise.all([ask(getCoachSettings), ask(listPackages).then((answer) => answer.items)])
  const pack = packs.find((p) => p.id === id)
  if (!pack) notFound()
  const kinds = pack.kinds.filter((k): k is PackKind => k === 'private' || k === 'semi_private' || k === 'group' || k === 'hitting')
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/me/prices" label={settings.offersCoaching ? PROFILE_COPY.lessonsPrices : PROFILE_COPY.hittingPrices} />
      <h1 className="px-1 text-2xl font-bold">{C.editPack}</h1>
      <PackForm pack={{ id: pack.id, name: pack.name, credits: pack.credits, kinds: [...new Set(kinds)], priceCents: pack.priceCents, durationMinutes: pack.durationMinutes, validDays: pack.validDays, active: pack.active }} defaultKind={settings.offersCoaching ? 'private' : 'hitting'} />
    </div>
  )
}
