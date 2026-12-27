"use client"
import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { getMoveRequest, okMoveRequest, type MoveCard, type MoveConflictDetails } from '@/lib/moves-api'
import { MOVE_REQUEST_COPY, firstName, staysBookedLine } from '@/lib/move-format'
import { MoveChangeRows, MoveReasonLine } from '@/components/move-change'

export function MoveOkPanel({ card, token, from, onCard, youPlayerId = null }: { card: MoveCard; token: string | null; from: string; onCard: (card: MoveCard) => void; youPlayerId?: string | null }) {
  const [sending, setSending] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const told = card.players.filter((p) => p.answer === 'told' && p.allowed.includes('ok'))
  if (!told.length) return null
  const place = card.dates.length > 0 && card.dates.every((d) => !d.changes.includes('time'))

  async function ok(playerId: string, name: string) {
    setSending(playerId)
    try {
      const res = await send(okMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version, playerIds: [playerId] }, headers: { 'X-Link-Token': token } }, newId())
      toast.success(staysBookedLine(firstName(name), youPlayerId !== null && playerId === youPlayerId))
      onCard(res)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const fresh = ((error.details ?? {}) as Partial<MoveConflictDetails>).card ?? null
        if (fresh) {
          onCard(fresh)
          return
        }
        try {
          onCard(await send(getMoveRequest, { path: { changeId: card.changeId }, headers: { 'X-Link-Token': token } }))
        } catch {
          setNotice(MOVE_REQUEST_COPY.changed)
        }
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-4">
        {card.dates.map((date, i) => <MoveChangeRows key={i} date={date} />)}
      </div>
      <MoveReasonLine reason={card.reason} note={card.note} />
      {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
      {told.map((p) => (
        <div key={p.playerId} className="space-y-3 rounded-xl border p-4">
          <p className="text-sm">{firstName(p.name)} keeps the spot. If the new {place ? 'place' : 'time'} doesn’t work, cancelling is free until it starts.</p>
          <div className="grid gap-2">
            <Button disabled={sending !== null} onClick={() => ok(p.playerId, p.name)}>OK</Button>
            <Link href={`/moves/${card.changeId}/cant-make-it?player=${encodeURIComponent(p.playerId)}&from=${encodeURIComponent(from)}`}
              className="flex min-h-11 w-full items-center justify-center rounded-xl border text-sm font-semibold text-red-700 hover:bg-gray-50">Can’t make it</Link>
          </div>
        </div>
      ))}
    </div>
  )
}
