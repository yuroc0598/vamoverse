import { MOVE_COPY, nameList } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { OPEN_STATUSES } from '../bookings/status'
import { playersText } from '../payments/orders'

interface Booked { bookingId: string; name: string; sessionId: string; paidByCard: boolean; startsAt: Date; timezone: string }

export interface MovePreview { affected: { bookingId: string; name: string }[]; paidByCard: string[]; text: string }

export async function bookedIn(t: Db, sessionIds: string[]): Promise<Booked[]> {
  return t.query<Booked>(
    `SELECT b.id AS "bookingId", b.player_name AS name, b.session_id AS "sessionId", (b.payment_status = 'paid') AS "paidByCard",
       s.starts_at AS "startsAt", o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND b.status = ANY($2) ORDER BY s.starts_at, b.created_at, b.id`, [sessionIds, OPEN_STATUSES])
}

export function movePreview(booked: Booked[], cancelledSessionIds: string[] = []): MovePreview {
  const names = [...new Set(booked.map((b) => b.name))]
  const card = [...new Set(booked.filter((b) => b.paidByCard).map((b) => b.name))]
  const gone = [...new Map(booked.filter((b) => cancelledSessionIds.includes(b.sessionId)).map((b) => [b.sessionId, b])).values()]
  const dates = gone.map((b) => formatDateTime(b.startsAt, b.timezone, { hour: undefined, minute: undefined }))
  const text = [
    names.length ? MOVE_COPY.willBeTold.replace('{names}', playersText(names)) : MOVE_COPY.noOneBooked,
    card.length ? MOVE_COPY.paidByCard.replace('{names}', playersText(card)) : null,
    dates.length ? MOVE_COPY.cantMove.replace('{dates}', nameList(dates)).replace('{they}', dates.length === 1 ? 'it’s' : 'they’re') : null,
  ].filter(Boolean).join(' ')
  return { affected: booked.map((b) => ({ bookingId: b.bookingId, name: b.name })), paidByCard: card, text }
}
