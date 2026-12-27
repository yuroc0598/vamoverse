"use client"
import { useState } from 'react'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { declineRegistrationInvite, getRegistration, previewDeclineRegistrationInvite } from '@/api/sdk.gen'
import type { DeclineInvitePreview, RegistrationDetail } from '@/api/types.gen'
import { InviteDeclineQuestion } from '@/components/chat/invite-card'
import { firstName } from '@/lib/move-format'
import { formatMoney } from '@/lib/format'
import {
  campDeclineChanged, campDeclineDayRange, campDeclineRemoved, campDeclineSession, campDeclineTitle, campDeclineTold,
  changedPreviewOf,
} from '@/lib/camp-decline'

export async function openCampDecline(registrationId: string): Promise<{ preview: DeclineInvitePreview; detail: RegistrationDetail }> {
  const [preview, detail] = await Promise.all([
    send(previewDeclineRegistrationInvite, { path: { registrationId } }),
    send(getRegistration, { path: { registrationId } }),
  ])
  return { preview, detail }
}

function totalOf(detail: RegistrationDetail): number | null {
  const candidates = [detail.payByCard?.amountCents ?? null, detail.balanceDueCents ?? null, detail.howToPay?.amountCents ?? null]
  return candidates.find((c): c is number => typeof c === 'number' && c > 0) ?? null
}

function timedDays(preview: DeclineInvitePreview, detail: RegistrationDetail): { dayId: string; dayLabel: string; startsAt: string; endsAt?: string | null }[] {
  const ends = new Map(detail.days.map((d) => [d.id, d.endsAt instanceof Date ? d.endsAt.toISOString() : d.endsAt]))
  return preview.days.map((d) => ({
    dayId: d.dayId, dayLabel: d.dayLabel,
    startsAt: d.startsAt instanceof Date ? d.startsAt.toISOString() : (d.startsAt as unknown as string),
    endsAt: ends.get(d.dayId) ?? null,
  }))
}

export function CampDeclineDialog({ preview: initial, detail: initialDetail, timeZone, onDone, onBack }: {
  preview: DeclineInvitePreview; detail: RegistrationDetail; timeZone: string
  onDone: (message: string) => void; onBack: () => void
}) {
  const [preview, setPreview] = useState(initial)
  const [detail, setDetail] = useState(initialDetail)
  const [changed, setChanged] = useState<string | null>(null)
  const [fault, setFault] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [key] = useState(() => newId())
  const coachFirst = firstName(detail.hosts[0]?.name ?? '')
  const days = timedDays(preview, detail)
  const range = campDeclineDayRange(days, timeZone)

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setFault(null)
    try {
      const result = await send(declineRegistrationInvite, { path: { registrationId: preview.registrationId }, body: { version: preview.version } }, key)
      onDone(result.message)
    } catch (error) {
      const fresh = changedPreviewOf(error)
      if (fresh) {
        try {
          const next = await send(getRegistration, { path: { registrationId: preview.registrationId } })
          const removed = campDeclineRemoved(preview.days, fresh)
          const price = totalOf(next)
          setChanged(campDeclineChanged(removed, fresh.days.map((d) => d.dayLabel), price ? formatMoney(price) : null))
          setPreview(fresh)
          setDetail(next)
        } catch (retry) {
          setFault(retry instanceof Error ? retry.message : 'Something went wrong.')
        } finally {
          setBusy(false)
        }
        return
      }
      setFault(error instanceof Error ? error.message : 'Something went wrong.')
      setBusy(false)
    }
  }

  return (
    <InviteDeclineQuestion
      title={campDeclineTitle(preview.playerName, preview.days.length)}
      sessionLine={campDeclineSession(preview.eventTitle, preview.days.map((d) => d.dayLabel), range)}
      toldLine={campDeclineTold(coachFirst, preview.days.length, preview.spotsLine)}
      busy={busy}
      notice={changed ?? fault}
      onConfirm={() => void confirm()}
      onBack={() => { if (!busy) onBack() }}
    />
  )
}
