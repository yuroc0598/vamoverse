import type { ManagedSession } from '@/api/types.gen'
import { zonedParts } from '@/lib/time'

export interface EditFormState {
  date: string
  startTime: string
  durationMinutes: number
  priceDollars: string
  levelSystem: string
  levelMin: string
  levelMax: string
  ageMin: number | null
  ageMax: number | null
  capacity: number
  courtId: string
  locationName: string
  courtStatus: 'unknown' | 'walk_up' | 'booked' | 'needs_booking'
  courtConfirmation: string
  note: string
}

export interface EditDelta {
  update: Record<string, unknown>
  moved: { date?: string; startTime?: string; courtId?: string } | null
}

const numOrNull = (value: string): number | null => {
  const n = Number(value)
  return value.trim() === '' || Number.isNaN(n) ? null : n
}

export function editDeltaOf(form: EditFormState, session: ManagedSession, serverCourtId?: string | null): EditDelta {
  const parts = zonedParts(new Date(session.startsAt), session.timezone)
  const realCourtId = serverCourtId === undefined ? session.courtId ?? '' : serverCourtId ?? ''
  const update: Record<string, unknown> = {
    date: form.date,
    startTime: form.startTime,
    durationMinutes: form.durationMinutes,
    levelSystem: form.levelSystem || null,
    levelMin: form.levelSystem ? numOrNull(form.levelMin) : null,
    levelMax: form.levelSystem ? numOrNull(form.levelMax) : null,
    ageMin: form.ageMin,
    ageMax: form.ageMax,
    capacity: form.capacity,
    note: form.note || null,
    courtStatus: form.courtStatus,
    courtConfirmation: form.courtConfirmation || null,
  }
  const dollars = Number(form.priceDollars)
  if (form.priceDollars.trim() !== '' && !Number.isNaN(dollars) && dollars >= 0) {
    update.priceCents = Math.round(dollars * 100)
  }
  if (form.courtId && (realCourtId !== '' || form.courtId !== (session.courtId ?? ''))) {
    update.courtId = form.courtId
  } else if (form.locationName.trim()) {
    update.locationName = form.locationName.trim()
  }
  const moved: NonNullable<EditDelta['moved']> = {}
  if (form.date !== parts.date) moved.date = form.date
  if (form.startTime !== parts.time) moved.startTime = form.startTime
  if (form.courtId && form.courtId !== (session.courtId ?? '')) moved.courtId = form.courtId
  return { update, moved: Object.keys(moved).length ? moved : null }
}

export function forNamesOf(roster: { playerName: string; status: string }[]): string[] {
  return roster.filter((r) => ['confirmed', 'held', 'attended'].includes(r.status)).map((r) => r.playerName)
}

export function privatePriceLine(priceCents: number, bookedFirst: string | null): string | null {
  if (!bookedFirst) return null
  return `Price $${Math.round(priceCents / 100)}. ${bookedFirst} booked at this price, so it stays.`
}

export function editBlockedOf(session: { status: string; startsAt: Date | string; endsAt: Date | string }, now: Date): 'on' | 'over' | null {
  if (session.status === 'cancelled' || session.status === 'late_cancelled') return 'over'
  const start = new Date(session.startsAt).getTime()
  const end = new Date(session.endsAt).getTime()
  if (now.getTime() >= end) return 'over'
  if (now.getTime() >= start) return 'on'
  return null
}

export function matchCourtId(courts: { id: string; name: string }[], locationName: string | null): string | null {
  if (!locationName) return null
  const want = locationName.trim().toLowerCase()
  return courts.find((c) => c.name.trim().toLowerCase() === want)?.id ?? null
}
