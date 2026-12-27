import Link from 'next/link'
import { notFound } from 'next/navigation'
import { INVITE_PRIVATE_COPY as C, formatHeldUntil } from '@/lib/format'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getBooking, getCoachPlayer, getCoachSettings } from '@/api/sdk.gen'

export default async function InviteSentPage({ params, searchParams }: { params: Promise<{ playerId: string }>; searchParams: Promise<{ booking?: string }> }) {
  await requireProviderPage()
  const [{ playerId }, query] = await Promise.all([params, searchParams])
  if (!query.booking) notFound()
  const [p, settings, detail] = await Promise.all([
    orNotFound(ask(getCoachPlayer, { path: { playerId } })),
    ask(getCoachSettings),
    orNotFound(ask(getBooking, { path: { bookingId: query.booking } })),
  ])
  const expires = detail.booking.offerExpiresAt ?? detail.booking.holdExpiresAt
  if (!expires) notFound()
  const payer = p.junior ? p.contactName : p.playerName
  const first = payer.trim().split(/\s+/)[0]
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-8">
      <h1 className="px-1 pb-1 text-[20px] font-bold text-[#1D2124]">{C.sentTitle.replace('{name}', payer)}</h1>
      <p className="px-1 text-[15px] text-[#646B6F]">{C.waitingLine.replace('{name}', first).replace('{when}', formatHeldUntil(expires, settings.timezone))}</p>
      <div className="mt-4">
        <Link href={`/people/${playerId}`} className="flex min-h-11 w-full items-center justify-center rounded-full bg-[#426D57] px-4 text-[15px] font-semibold text-white">{C.done}</Link>
      </div>
    </div>
  )
}
