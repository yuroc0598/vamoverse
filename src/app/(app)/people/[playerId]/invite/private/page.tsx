import Link from 'next/link'
import { hasAnySlots, OPEN_TIMES_COPY } from '@/lib/open-times'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachPlayer, getCoachSettings } from '@/api/sdk.gen'
import { openTimesSectionProps } from '@/lib/open-times-props'
import { InviteTimesList } from '../invite-times-list'

export default async function InvitePrivatePage({ params }: { params: Promise<{ playerId: string }> }) {
  await requireProviderPage()
  const { playerId } = await params
  const [p, settings] = await Promise.all([
    orNotFound(ask(getCoachPlayer, { path: { playerId } })),
    ask(getCoachSettings),
  ])
  const back = `/people/${playerId}`
  const section = await openTimesSectionProps(settings.slug, {
    signedIn: true,
    signInHref: `/login?next=${encodeURIComponent(`/people/${playerId}/invite/private`)}`,
    offersCoaching: settings.offersCoaching,
    offersHitting: settings.offersHitting,
    forPlayerId: playerId,
  })
  void p
  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="px-4 pt-2">
        <Link href={back} className="text-sm font-medium text-clay-600 hover:underline">Back</Link>
      </div>
      {hasAnySlots(section.open) ? (
        <InviteTimesList section={section} playerId={playerId} />
      ) : (
        <p className="px-4 py-8 text-center text-sm text-[#646B6F]">{OPEN_TIMES_COPY.emptyDay}</p>
      )}
    </div>
  )
}
