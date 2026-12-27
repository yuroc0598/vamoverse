import Link from 'next/link'
import { redirect } from 'next/navigation'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { businessNow } from '@/web/config'
import { getMoveRequest } from '@/lib/moves-api'
import { mayComeOff, ownBookingLink } from '@/lib/move-cancel'
import { MOVE_REQUEST_COPY } from '@/lib/move-format'
import { CantMakeItForm } from './cant-make-it-form'

export default async function MoveCantMakeItPage({ params, searchParams }: { params: Promise<{ changeId: string }>; searchParams: Promise<{ t?: string; from?: string; player?: string }> }) {
  const [{ changeId }, { t: token, from, player }] = await Promise.all([params, searchParams])
  await requireOnboarded()
  const card = await orNotFound(ask(getMoveRequest, { path: { changeId }, headers: { 'X-Link-Token': token ?? null } }))
  const returnTo = from || `/moves/${changeId}/answers`
  const now = businessNow().getTime()
  const free = mayComeOff(card, now)
  const named = card.players.find((p) => p.playerId === player)?.playerId ?? null
  if (named ? !free.some((p) => p.playerId === named) : !free.length) {
    const booking = ownBookingLink(card, { playerId: named, returnTo, token: token ?? null, now })
    if (booking) redirect(booking.href)
  }
  return (
    <div className="mx-auto w-full max-w-md space-y-5 rounded-2xl border bg-white p-5">
      <div className="flex items-center justify-end">
        <Link href={returnTo} className="flex min-h-11 items-center px-2 text-sm text-muted-foreground hover:text-foreground">{MOVE_REQUEST_COPY.close}</Link>
      </div>
      <CantMakeItForm initial={card} token={token ?? null} playerId={named} returnTo={returnTo} />
    </div>
  )
}
