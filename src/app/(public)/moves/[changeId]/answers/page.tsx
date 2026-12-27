import Link from 'next/link'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { businessDayIn } from '@/app/(public)/b/[id]/booking-details'
import { getMoveRequest } from '@/lib/moves-api'
import { MOVE_REQUEST_COPY, answerTitle } from '@/lib/move-format'
import { AnswerMoveFlow } from './answers-form'

export default async function MoveAnswersPage({ params, searchParams }: { params: Promise<{ changeId: string }>; searchParams: Promise<{ t?: string; from?: string; choice?: string; player?: string }> }) {
  const [{ changeId }, { t: token, from, choice, player }] = await Promise.all([params, searchParams])
  await requireOnboarded()
  const card = await orNotFound(ask(getMoveRequest, { path: { changeId }, headers: { 'X-Link-Token': token ?? null } }))
  const returnTo = from || '/calendar'
  const timeZone = card.dates[0]?.timezone ?? 'America/Los_Angeles'
  const nowDay = businessDayIn(timeZone)
  const presetChoice: 'yes' | 'no' | null = choice === 'yes' ? 'yes' : choice === 'no' ? 'no' : null
  const preset = presetChoice && player && card.players.some((p) => p.playerId === player) ? { playerId: player, choice: presetChoice } : null
  return (
    <div className="mx-auto w-full max-w-md space-y-5 rounded-2xl border bg-white p-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{answerTitle(card)}</h1>
        <Link href={returnTo} className="flex min-h-11 items-center px-2 text-sm text-muted-foreground hover:text-foreground">{MOVE_REQUEST_COPY.close}</Link>
      </div>
      <AnswerMoveFlow initial={card} token={token ?? null} returnTo={returnTo} preset={preset} nowDay={nowDay} />
    </div>
  )
}
