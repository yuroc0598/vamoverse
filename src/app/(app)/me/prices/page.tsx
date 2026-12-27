import { ME_PROFILE_COPY, PROFILE_COPY, PRICES_COPY as C } from '@/lib/format'
import { hubBack, isHubOrigin } from '@/lib/hub-return'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings, listPackages } from '@/api/sdk.gen'
import { ProfileShell } from '../../settings/profile/profile-shell'
import { PricesClient, type RateData } from './prices-client'

export default async function PricesPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  await requireProviderPage()
  const { from } = await searchParams
  const back = isHubOrigin(from) ? hubBack(from) : { href: '/settings/profile', label: ME_PROFILE_COPY.editProfile }
  const [s, packs] = await Promise.all([ask(getCoachSettings), ask(listPackages).then((answer) => answer.items)])
  const rates: RateData[] = [
    ...(s.offersCoaching
      ? [
          { kind: 'private', cents: s.ratePrivateCents, minutes: s.privateMinutes },
          { kind: 'semi_private', cents: s.rateSemiPrivateCents, minutes: null },
          { kind: 'group', cents: s.rateGroupCents, minutes: null },
        ] as RateData[]
      : []),
    ...(s.offersHitting ? [{ kind: 'hitting', cents: s.rateHittingCents, minutes: s.hittingMinutes } as RateData] : []),
  ]
  const cancelNote = s.cancelWindowHours === 0 ? C.cancelNoteAny : C.cancelNote.replace('{hours}', String(s.cancelWindowHours))
  return (
    <ProfileShell title={s.offersCoaching ? PROFILE_COPY.lessonsPrices : PROFILE_COPY.hittingPrices} backHref={back.href} backLabel={back.label}>
      <PricesClient rates={rates} packs={packs.map((p) => ({ id: p.id, name: p.name, credits: p.credits, kinds: [...p.kinds], priceCents: p.priceCents }))} allHref={s.offersCoaching ? '/lessons' : '/hitting'} cancelNote={cancelNote} hitting={!s.offersCoaching} />
    </ProfileShell>
  )
}
