"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send as apiSend } from '@/lib/client/actions'
import { createOffering } from '@/api/sdk.gen'
import { INVITE_PRIVATE_COPY as C } from '@/lib/format'

export function SendInvitePanel({ playerId, kind, title, forLine, whenLine, lengthLine, priceLine, courtLine, payerLine, startDate, startTime, durationMinutes, priceCents, courtId, methods, cardTiming }: {
  playerId: string
  kind: 'private' | 'hitting'
  title: string
  forLine: string
  whenLine: string
  lengthLine: string
  priceLine: string
  courtLine: string | null
  payerLine: string
  startDate: string
  startTime: string
  durationMinutes: number
  priceCents: number
  courtId: string | null
  methods: Array<'card' | 'venmo' | 'zelle' | 'cash'>
  cardTiming: 'at_booking' | null
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function send() {
    if (pending) return
    setPending(true)
    try {
      const created = await apiSend(createOffering, { body: {
        kind, visibility: 'invite', forPlayerId: playerId, startDate, startTime,
        durationMinutes, priceCents, courtId, capacity: 1, title, methods, cardTiming,
      } })
      const bookingId = created.booking?.id
      if (!bookingId) throw new Error('No booking came back.')
      router.push(`/people/${playerId}/invite/sent?booking=${bookingId}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      router.push(`/people/${playerId}/invite/private`)
    } finally {
      setPending(false)
    }
  }

  const row = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-[14px] text-[#646B6F]">{label}</span>
      <span className="text-right text-[15px] text-[#1D2124]">{value}</span>
    </div>
  )

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-8">
      <h1 className="px-1 pb-3 text-[20px] font-bold text-[#1D2124]">{C.sendTitle}</h1>
      <div className="rounded-2xl bg-white p-4">
        {row(C.forLine, forLine)}
        {row(C.whenLine, whenLine)}
        {row(C.lengthLine, lengthLine)}
        {row(C.priceLine, priceLine)}
        {courtLine && row(C.courtLine, courtLine)}
        <p className="pt-2 text-[14px] text-[#646B6F]">{payerLine}</p>
      </div>
      <div className="mt-4">
        <Button className="w-full" disabled={pending} onClick={send}>{pending ? 'Sending…' : C.sendTitle}</Button>
      </div>
    </div>
  )
}
