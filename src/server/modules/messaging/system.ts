import { maybeOne, type Db } from '../../db'
import { newId } from '../../ids'
import { MESSAGE_COPY } from '@/lib/format'
import { formatDateTime, formatTime } from '@/lib/time'
import { directThread } from './messages'

const first = (name: string) => name.trim().split(/\s+/)[0] || name

function shortWhen(startsAt: Date, timeZone: string): string {
  return `${formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })} at ${formatTime(startsAt, timeZone).replace(/[\u202f\u00a0]/g, ' ').replace(':00 ', ' ')}`
}

async function coachFirstName(t: Db, providerId: string): Promise<string> {
  return first((await maybeOne<{ name: string }>(t, `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId]))!.name)
}

async function existingThread(t: Db, providerId: string, familyUserId: string): Promise<string | null> {
  return (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [providerId, familyUserId]))?.id ?? null
}

async function createWithLine(t: Db, providerId: string, familyUserId: string, kind: 'booked' | 'joined', body: string): Promise<void> {
  const threadId = await directThread(t, providerId, familyUserId)
  await t.query(`INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ($1, $2, $3, 'system', $4)`, [newId('msg'), threadId, body, kind])
  await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [threadId])
}

export async function postSystemMessage(t: Db, input: { kind: 'booked'; bookingIds: string[] }): Promise<void> {
  if (!input.bookingIds.length) return
  const rows = await t.query<{ providerId: string; familyUserId: string; who: string; kind: keyof typeof MESSAGE_COPY.sysWhat; startsAt: Date; timezone: string }>(
    `SELECT b.provider_id AS "providerId", b.booked_by_user_id AS "familyUserId", p.display_name AS who, o.kind, s.starts_at AS "startsAt", o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN players p ON p.id = b.player_id
     WHERE b.id = ANY($1::text[]) AND o.kind IN ('private', 'hitting') ORDER BY s.starts_at`, [input.bookingIds])
  const done = new Set<string>()
  for (const r of rows) {
    const key = `${r.providerId}:${r.familyUserId}`
    if (done.has(key)) continue
    done.add(key)
    if (await existingThread(t, r.providerId, r.familyUserId)) continue
    const group = rows.filter((x) => `${x.providerId}:${x.familyUserId}` === key)
    const who = [...new Set(group.map((x) => first(x.who)))].join(MESSAGE_COPY.listAnd)
    // Veto rule: the line's subject is always the player, so the session
    // noun stays bare ('Mia booked a private lesson…'); the possessive form
    // ('Dave booked Leo's…') belongs to the booking_confirmed update template.
    const what = `a ${MESSAGE_COPY.sysWhat[r.kind].replace(/^a /, '')}`
    const body = MESSAGE_COPY.sysBooked.replace('{who}', who).replace('{what}', what).replace('{coach}', await coachFirstName(t, r.providerId))
      .replace('{when}', shortWhen(r.startsAt, r.timezone))
    await createWithLine(t, r.providerId, r.familyUserId, 'booked', body)
  }
}

export async function postJoined(t: Db, providerId: string, familyUserId: string, familyName: string): Promise<void> {
  if (await existingThread(t, providerId, familyUserId)) return
  await createWithLine(t, providerId, familyUserId, 'joined', MESSAGE_COPY.sysJoined.replace('{who}', first(familyName)).replace('{coach}', await coachFirstName(t, providerId)))
}
