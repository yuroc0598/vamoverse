"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { cantMakeItMoveRequest, type MoveCard, type MoveConflictDetails } from '@/lib/moves-api'
import { MOVE_CANCEL_COPY, MOVE_REASON_LABELS, MOVE_REASON_ORDER, backText, cancelBothTitle, cancelSpotTitle, firstName, movedTermsLine, seesThisLine, whatChangedLine } from '@/lib/move-format'
import { mayComeOff, ownBookingLink, stillOn } from '@/lib/move-cancel'
import { ReasonPicker, WhatChangedBox } from '@/components/move-change'

export function CantMakeItForm({ initial, token, playerId, returnTo }: { initial: MoveCard; token: string | null; playerId: string | null; returnTo: string }) {
  const router = useRouter()
  const [card, setCard] = useState(initial)
  const [picked, setPicked] = useState<string[] | null>(() => {
    const told = mayComeOff(initial)
    if (playerId && told.some((p) => p.playerId === playerId)) return [playerId]
    if (told.length === 1) return [told[0].playerId]
    return null
  })
  const [reasonKey, setReasonKey] = useState<string | null>(() => {
    const time = initial.dates.some((d) => d.changes.includes('time'))
    return time ? 'new_time_doesnt_work' : 'new_place_doesnt_work'
  })
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const told = mayComeOff(card)
  const coach = firstName(card.askedByName)
  const both = told.length === 2

  async function submit() {
    if (!picked) return
    if (!reasonKey) {
      setMissing(true)
      return
    }
    setSending(true)
    try {
      await send(cantMakeItMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version, playerIds: picked, reasonKey, note: note || null }, headers: { 'X-Link-Token': token } }, newId())
      toast.success(`${MOVE_CANCEL_COPY.cancelled}. ${coach} is told.`)
      router.push(returnTo)
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const fresh = ((error.details ?? {}) as Partial<MoveConflictDetails>).card ?? null
        if (fresh) {
          const kept = picked.filter((id) => mayComeOff(fresh).some((p) => p.playerId === id))
          setCard(fresh)
          setPicked(kept.length ? kept : null)
        }
        setNotice(whatChangedLine(null, null))
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
      setSending(false)
    }
  }

  if (!told.length) {
    const booking = ownBookingLink(card, { playerId, returnTo, token })
    return (
      <div className="space-y-3">
        {notice ? <WhatChangedBox line={notice} /> : <p className="text-sm">{MOVE_CANCEL_COPY.requestEnded}</p>}
        {booking?.booked && <Link href={booking.href} className="flex min-h-11 w-full items-center justify-center rounded-xl border text-sm font-semibold text-red-700 hover:bg-gray-50">{MOVE_CANCEL_COPY.cancel}</Link>}
        <Link href={returnTo} className="flex min-h-11 w-full items-center justify-center rounded-xl border text-sm font-semibold hover:bg-gray-50">{MOVE_CANCEL_COPY.back}</Link>
      </div>
    )
  }

  if (!picked) {
    return (
      <div className="space-y-3">
        <h2 className="text-base font-semibold">{MOVE_CANCEL_COPY.whoIsntComing}</h2>
        {notice && <WhatChangedBox line={notice} />}
        {told.map((p) => (
          <Button key={p.playerId} variant="outline" className="w-full" onClick={() => setPicked([p.playerId])}>{firstName(p.name)}</Button>
        ))}
        {both && <Button variant="outline" className="w-full" onClick={() => setPicked(told.map((p) => p.playerId))}>{MOVE_CANCEL_COPY.both}</Button>}
        <Link href={returnTo} className="flex min-h-11 w-full items-center justify-center rounded-xl border text-sm font-semibold hover:bg-gray-50">{MOVE_CANCEL_COPY.back}</Link>
      </div>
    )
  }

  const names = picked.map((id) => told.find((p) => p.playerId === id)?.name ?? card.players.find((p) => p.playerId === id)?.name ?? '').map(firstName)
  const title = picked.length > 1 ? cancelBothTitle(names, card.dates[0]?.title ?? '') : cancelSpotTitle(names[0] ?? '', card.dates[0]?.title ?? '')
  const backs = card.dates.flatMap((d) => d.bookings.filter((b) => stillOn(b) && picked.includes(b.playerId)).map((b) => backText(b.back, 'goes')))
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {backs.map((line, i) => <p key={i} className="text-sm">{movedTermsLine(coach, line)}</p>)}
      {notice && <WhatChangedBox line={notice} />}
      <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
        options={MOVE_REASON_ORDER} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coach)} missing={missing} />
      <div className="grid gap-2">
        <Button variant="destructive" disabled={sending} onClick={submit}>{picked.length > 1 ? MOVE_CANCEL_COPY.cancelSpots : MOVE_CANCEL_COPY.cancelSpot}</Button>
        {told.length > 1
          ? <Button variant="outline" disabled={sending} onClick={() => setPicked(null)}>{MOVE_CANCEL_COPY.back}</Button>
          : <Link href={returnTo} className="flex min-h-11 w-full items-center justify-center rounded-xl border text-sm font-semibold hover:bg-gray-50">{MOVE_CANCEL_COPY.back}</Link>}
      </div>
    </div>
  )
}
