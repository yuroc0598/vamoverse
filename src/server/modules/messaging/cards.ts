import type { Db } from '../../db'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { BOOKING_STATUS_LABELS, MESSAGE_COPY, SESSION_STATUS_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { directThread } from './messages'

export type CardKind = 'invited' | 'moved' | 'cancelled'
type CardAction = 'accept' | 'decline' | 'view'

export interface Card { kind: CardKind; bookingId: string; sessionId: string; whenText: string; statusText: string | null; actions: CardAction[] }

interface CardBooking {
  id: string
  sessionId: string
  providerId: string
  providerUserId: string
  coachName: string
  bookedByUserId: string
  playerId: string
  playerName: string
  junior: boolean
  title: string
  startsAt: Date
  timezone: string
  status: string
  sessionStatus: string
}

const CARD_BOOKING_SQL = `SELECT b.id, b.session_id AS "sessionId", b.provider_id AS "providerId", pr.user_id AS "providerUserId", pu.display_name AS "coachName",
    b.booked_by_user_id AS "bookedByUserId", b.player_id AS "playerId", p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,
    o.title, s.starts_at AS "startsAt", o.timezone, b.status, s.status AS "sessionStatus"
  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN players p ON p.id = b.player_id
  JOIN providers pr ON pr.id = b.provider_id JOIN users pu ON pu.id = pr.user_id`

function when(b: CardBooking): string {
  return formatDateTime(b.startsAt, b.timezone)
}

function headline(card: CardKind, b: CardBooking, more: number): string {
  const text = MESSAGE_COPY[card === 'invited' ? 'cardInvited' : card === 'moved' ? 'cardMoved' : 'cardCancelled']
    .replace('{coach}', b.coachName).replace('{who}', b.playerName).replace('{what}', b.title).replace('{when}', when(b))
  return more > 0 ? `${text}${MESSAGE_COPY.cardMore.replace('{n}', String(more))}` : text
}

export async function postBookingCard(t: Db, input: { bookingIds: string[]; card: CardKind }): Promise<void> {
  if (!input.bookingIds.length) return
  const rows = await t.query<CardBooking>(`${CARD_BOOKING_SQL} WHERE b.id = ANY($1::text[]) ORDER BY s.starts_at`, [input.bookingIds])
  const groups = new Map<string, CardBooking[]>()
  for (const b of rows) {
    const key = `${b.providerId}:${b.bookedByUserId}:${b.junior ? b.playerId : ''}`
    groups.set(key, [...(groups.get(key) ?? []), b])
  }
  for (const list of groups.values()) {
    const first = list[0]
    const threadId = await directThread(t, first.providerId, first.bookedByUserId, first.junior ? first.playerId : null)
    await t.query(
      `INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, booking_id, card) VALUES ($1, $2, $3, $4, 'booking', $5, $6)`,
      [newId('msg'), threadId, first.providerUserId, headline(input.card, first, list.length - 1), first.id, input.card])
    await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [threadId])
    await t.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [threadId, first.providerUserId])
  }
}

export async function cardsFor(db: Db, actor: Actor, items: { messageId: string; bookingId: string; kind: CardKind }[]): Promise<Map<string, Card>> {
  const out = new Map<string, Card>()
  if (!items.length) return out
  const rows = await db.query<CardBooking>(`${CARD_BOOKING_SQL} WHERE b.id = ANY($1::text[])`, [items.map((i) => i.bookingId)])
  const byId = new Map(rows.map((b) => [b.id, b]))
  for (const item of items) {
    const b = byId.get(item.bookingId)
    if (!b) continue
    const family = actor.userId === b.bookedByUserId
    const open = b.status === 'invited' && b.sessionStatus === 'scheduled' && new Date(b.startsAt) > new Date()
    const statusText = b.sessionStatus === 'cancelled' ? SESSION_STATUS_COPY.cancelled : BOOKING_STATUS_LABELS[b.status] ?? null
    out.set(item.messageId, {
      kind: item.kind, bookingId: b.id, sessionId: b.sessionId, whenText: when(b), statusText,
      actions: family && open && item.kind !== 'cancelled' ? ['accept', 'decline', 'view'] : ['view'],
    })
  }
  return out
}
