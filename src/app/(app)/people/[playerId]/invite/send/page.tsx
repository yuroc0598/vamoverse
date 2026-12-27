import { notFound } from 'next/navigation'
import { INVITE_PRIVATE_COPY as C, KIND_LABELS, formatMoney } from '@/lib/format'
import { formatOccurrence } from '@/lib/time'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachPlayer, getCoachSettings } from '@/api/sdk.gen'
import { SendInvitePanel } from '../send-invite-panel'

export default async function InviteSendPage({ params, searchParams }: { params: Promise<{ playerId: string }>; searchParams: Promise<{ starts?: string; ends?: string; price?: string; courtId?: string; court?: string }> }) {
  await requireProviderPage()
  const [{ playerId }, query] = await Promise.all([params, searchParams])
  const starts = query.starts ? new Date(query.starts) : null
  const ends = query.ends ? new Date(query.ends) : null
  const priceCents = query.price !== undefined ? Number(query.price) : NaN
  if (!starts || Number.isNaN(starts.getTime()) || !ends || Number.isNaN(ends.getTime()) || ends <= starts || !Number.isInteger(priceCents) || priceCents < 0) notFound()
  const [p, settings] = await Promise.all([
    orNotFound(ask(getCoachPlayer, { path: { playerId } })),
    ask(getCoachSettings),
  ])
  const hitter = !settings.offersCoaching
  const minutes = Math.round((ends.getTime() - starts.getTime()) / 60000)
  const methods = settings.payHow.methodChoices.filter((c) => c.allowed).map((c) => c.value)
  const cardTiming = methods.includes('card') ? 'at_booking' as const : null
  const whenLine = formatOccurrence(starts, ends, settings.timezone) ?? `${query.starts} – ${query.ends}`
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(starts).map((p) => [p.type, p.value]))
  const date = `${parts.year}-${parts.month}-${parts.day}`
  const time = parts.hour === '24' ? `00:${parts.minute}` : `${parts.hour}:${parts.minute}`
  const payer = p.junior ? p.contactName : p.playerName
  return (
    <SendInvitePanel
      playerId={playerId}
      kind={hitter ? 'hitting' : 'private'}
      title={hitter ? KIND_LABELS.hitting : KIND_LABELS.private}
      forLine={p.junior ? `${p.playerName} · ${p.contactName}` : p.playerName}
      whenLine={whenLine}
      lengthLine={C.lengthMinutes.replace('{n}', String(minutes))}
      priceLine={formatMoney(priceCents)}
      courtLine={query.court ?? null}
      payerLine={C.decideLine.replace('{name}', payer)}
      startDate={date}
      startTime={time}
      durationMinutes={minutes}
      priceCents={priceCents}
      courtId={query.courtId ?? null}
      methods={methods}
      cardTiming={cardTiming}
    />
  )
}
