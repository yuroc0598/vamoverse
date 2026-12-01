import { MOVE_COPY, nameList } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { OPEN_STATUSES } from '../bookings/status'

interface Booked { bookingId: string; name: string; payer: string; self: boolean; sessionId: string; paidByCard: boolean; startsAt: Date; timezone: string }

export interface MovePreview { affected: { bookingId: string; name: string }[]; paidByCard: string[]; changeText: string | null; text: string }

export async function bookedIn(t: Db, sessionIds: string[]): Promise<Booked[]> {
  return t.query<Booked>(
    `SELECT b.id AS "bookingId", b.player_name AS name, u.display_name AS payer, (b.player_id IS NULL OR p.user_id = b.booked_by_user_id) IS TRUE AS self,
       b.session_id AS "sessionId", (b.payment_status = 'paid' OR EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded') AND p.amount_cents > p.refund_requested_cents)) AS "paidByCard", s.starts_at AS "startsAt", o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1) AND b.status = ANY($2) ORDER BY s.starts_at, b.order_position NULLS LAST, b.created_at, b.id`, [sessionIds, OPEN_STATUSES])
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name

function toldNames(booked: Booked[]): string[] {
  const byPayer = new Map<string, { kids: string[] }>()
  for (const b of booked) {
    const entry = byPayer.get(b.payer) ?? { kids: [] }
    if (!b.self && !entry.kids.includes(first(b.name))) entry.kids.push(first(b.name))
    byPayer.set(b.payer, entry)
  }
  return [...byPayer.entries()].map(([payer, e]) => (e.kids.length ? `${payer} (${nameList(e.kids)})` : payer))
}

function clock(at: Date, timeZone: string): string {
  const minutes = Number(new Intl.DateTimeFormat('en-US', { timeZone, minute: 'numeric' }).format(new Date(at)))
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: minutes ? '2-digit' : undefined }).format(new Date(at)).replace(/\u202f/g, ' ')
}

export function changeText(from: Date, to: Date, timeZone: string): string {
  const day = (at: Date) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date(at))
  const date = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(at))
  if (date(from) === date(to)) return `${day(from)} ${clock(from, timeZone)} → ${clock(to, timeZone)}`
  const full = (at: Date) => `${new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(at))} ${clock(at, timeZone)}`
  return `${full(from)} → ${full(to)}`
}

export function movePreview(booked: Booked[], cancelledSessionIds: string[] = [], change: string | null = null): MovePreview {
  const names = toldNames(booked)
  const card = toldNames(booked.filter((b) => b.paidByCard))
  const gone = [...new Map(booked.filter((b) => cancelledSessionIds.includes(b.sessionId)).map((b) => [b.sessionId, b])).values()]
  const dates = gone.map((b) => formatDateTime(b.startsAt, b.timezone, { hour: undefined, minute: undefined }))
  const text = [
    change ? `${change}.` : null,
    names.length ? MOVE_COPY.willBeTold.replace('{names}', nameList(names)) : MOVE_COPY.noOneBooked,
    card.length ? MOVE_COPY.paidByCard.replace('{names}', nameList(card)) : null,
    dates.length ? MOVE_COPY.cantMove.replace('{dates}', nameList(dates)).replace('{they}', dates.length === 1 ? 'it’s' : 'they’re') : null,
  ].filter(Boolean).join(' ')
  return { affected: booked.map((b) => ({ bookingId: b.bookingId, name: b.name })), paidByCard: card, changeText: change, text }
}
