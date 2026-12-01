import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { isClientUser } from '../clients/clients'
import { MESSAGE_COPY } from '@/lib/format'

export interface Thread {
  id: string
  kind: 'direct' | 'offering' | 'event' | 'event_direct'
  title: string
  providerId: string
  lastMessageAt: Date | null
  lastMessage: string | null
  unread: number
}

export interface Message { id: string; senderUserId: string; senderName: string; body: string; createdAt: Date; mine: boolean }

const IN_GROUP = `(b.status IN ('confirmed','attended') OR (b.status = 'cancelled' AND s.status = 'cancelled'))`

async function syncOfferingMembers(db: Db, conversationId: string): Promise<void> {
  const qualifying = `SELECT DISTINCT b.booked_by_user_id FROM conversations c
       JOIN bookings b ON b.offering_id = c.offering_id JOIN sessions s ON s.id = b.session_id
       WHERE c.id = $1 AND ${IN_GROUP} AND s.starts_at > now() - interval '30 days'`
  await db.query(
    `DELETE FROM conversation_members m USING conversations c JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND c.id = m.conversation_id AND m.user_id <> pr.user_id AND m.user_id NOT IN (${qualifying})`, [conversationId])
  await db.query(
    `INSERT INTO conversation_members (conversation_id, user_id)
     SELECT c.id, pr.user_id FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
     UNION
     SELECT DISTINCT c.id, b.booked_by_user_id FROM conversations c
       JOIN bookings b ON b.offering_id = c.offering_id JOIN sessions s ON s.id = b.session_id
       WHERE c.id = $1 AND ${IN_GROUP} AND s.starts_at > now() - interval '30 days'
     ON CONFLICT DO NOTHING`, [conversationId])
}

async function syncEventMembers(db: Db, conversationId: string): Promise<void> {
  const convo = await maybeOne<{ kind: string; eventId: string; directUserId: string | null }>(db,
    `SELECT kind, event_id AS "eventId", direct_user_id AS "directUserId" FROM conversations WHERE id = $1`, [conversationId])
  if (!convo) return
  const qualifying = convo.kind === 'event'
    ? `SELECT user_id FROM event_hosts WHERE event_id = $2 AND status = 'accepted' AND user_id IS NOT NULL
       UNION SELECT r.booked_by_user_id FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE r.event_id = $2 AND (r.status IN ('held','confirmed','waitlisted','offered') OR (r.status = 'cancelled' AND e.status = 'cancelled'))`
    : `SELECT user_id FROM event_hosts WHERE event_id = $2 AND status = 'accepted' AND user_id IS NOT NULL UNION SELECT $3::text`
  const params = convo.kind === 'event' ? [conversationId, convo.eventId] : [conversationId, convo.eventId, convo.directUserId]
  await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id NOT IN (${qualifying})`, params)
  await db.query(`INSERT INTO conversation_members (conversation_id, user_id) SELECT $1, u FROM (${qualifying}) q(u) WHERE u IS NOT NULL ON CONFLICT DO NOTHING`, params)
}

async function requireMember(db: Db, actor: Actor, conversationId: string) {
  const convo = await maybeOne<{ id: string; kind: Thread['kind']; providerId: string; title: string; providerUserId: string; directUserId: string | null }>(db,
    `SELECT c.id, c.kind, c.provider_id AS "providerId", c.title, pr.user_id AS "providerUserId", c.direct_user_id AS "directUserId"
     FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [conversationId])
  if (!convo) throw fail.notFound('Conversation')
  if (convo.kind === 'offering') await syncOfferingMembers(db, convo.id)
  if (convo.kind === 'event' || convo.kind === 'event_direct') await syncEventMembers(db, convo.id)
  const member = await maybeOne(db, `SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  if (!member) throw fail.notFound('Conversation')
  return convo
}

export async function listThreads(db: Db, actor: Actor): Promise<Thread[]> {
  const offeringThreads = await db.query<{ id: string }>(
    `SELECT DISTINCT c.id FROM conversations c JOIN bookings b ON b.offering_id = c.offering_id
     WHERE c.kind = 'offering' AND b.booked_by_user_id = $1`, [actor.userId])
  for (const t of offeringThreads) await syncOfferingMembers(db, t.id)
  const eventThreads = await db.query<{ id: string }>(
    `SELECT DISTINCT c.id FROM conversations c WHERE c.kind IN ('event','event_direct') AND (
       EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $1 AND h.status = 'accepted')
       OR (c.kind = 'event' AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = c.event_id AND r.booked_by_user_id = $1))
       OR c.direct_user_id = $1)`, [actor.userId])
  for (const t of eventThreads) await syncEventMembers(db, t.id)
  return db.query<Thread>(
    `SELECT c.id, c.kind, c.provider_id AS "providerId", c.last_message_at AS "lastMessageAt",
       CASE WHEN c.kind = 'direct' AND pr.user_id = $1 THEN du.display_name WHEN c.kind = 'direct' THEN pu.display_name
            WHEN c.kind = 'event_direct' AND c.direct_user_id = $1 THEN c.title || ' · Organizers'
            WHEN c.kind = 'event_direct' THEN c.title || ' · ' || du.display_name ELSE c.title END AS title,
       (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS "lastMessage",
       (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_user_id <> $1
          AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int AS unread
     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id
     JOIN providers pr ON pr.id = c.provider_id JOIN users pu ON pu.id = pr.user_id
     LEFT JOIN users du ON du.id = c.direct_user_id
     WHERE cm.user_id = $1 ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC`, [actor.userId])
}

export async function readThread(db: Db, actor: Actor, conversationId: string): Promise<{ thread: { id: string; title: string; kind: Thread['kind'] }; messages: Message[] }> {
  const convo = await requireMember(db, actor, conversationId)
  const messages = await db.query<Message>(
    `SELECT * FROM (SELECT m.id, m.sender_user_id AS "senderUserId", u.display_name AS "senderName", m.body, m.created_at AS "createdAt",
       m.sender_user_id = $2 AS mine FROM messages m JOIN users u ON u.id = m.sender_user_id
       WHERE m.conversation_id = $1 ORDER BY m.created_at DESC LIMIT 200) recent ORDER BY "createdAt"`, [conversationId, actor.userId])
  await db.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  let title = convo.title
  if (convo.kind === 'event_direct') {
    const family = await maybeOne<{ userId: string; name: string }>(db,
      `SELECT c.direct_user_id AS "userId", u.display_name AS name FROM conversations c JOIN users u ON u.id = c.direct_user_id WHERE c.id = $1`, [conversationId])
    title = family?.userId === actor.userId ? `${convo.title} · Organizers` : `${convo.title} · ${family?.name ?? ''}`
  }
  if (convo.kind === 'direct') {
    const other = await maybeOne<{ name: string }>(db,
      `SELECT u.display_name AS name FROM conversation_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = $1 AND cm.user_id <> $2 LIMIT 1`, [conversationId, actor.userId])
    title = other?.name ?? title
  }
  return { thread: { id: convo.id, title, kind: convo.kind }, messages }
}

async function requireActiveStudent(db: Db, actor: Actor, providerId: string, providerUserId: string, studentUserId: string): Promise<void> {
  if (await isClientUser(db, providerId, studentUserId)) return
  if (actor.userId !== providerUserId) {
    const coach = await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [providerUserId])
    throw fail.forbidden(MESSAGE_COPY.removedStudent.replace('{coach}', coach?.name ?? ''))
  }
  const student = await maybeOne<{ name: string }>(db,
    `SELECT COALESCE((SELECT p.display_name FROM clients c JOIN players p ON p.id = c.player_id
       WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY p.display_name LIMIT 1), u.display_name) AS name
     FROM users u WHERE u.id = $2`, [providerId, studentUserId])
  throw fail.forbidden(MESSAGE_COPY.removedByCoach.replace('{name}', student?.name ?? ''))
}

export async function sendMessage(db: Db, actor: Actor, conversationId: string, body: string): Promise<Message> {
  const convo = await requireMember(db, actor, conversationId)
  if (convo.kind === 'direct' && convo.directUserId) await requireActiveStudent(db, actor, convo.providerId, convo.providerUserId, convo.directUserId)
  const id = newId('msg')
  return tx(async (t) => {
    await t.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body) VALUES ($1, $2, $3, $4)`, [id, conversationId, actor.userId, body])
    await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [conversationId])
    await t.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
    const recipients = await t.query<{ userId: string }>(
      `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [conversationId, actor.userId])
    const host = convo.kind === 'event' && Boolean(await maybeOne(t,
      `SELECT 1 FROM event_hosts h JOIN conversations c ON c.event_id = h.event_id WHERE c.id = $1 AND h.user_id = $2 AND h.status = 'accepted'`, [conversationId, actor.userId]))
    const broadcast = (convo.kind === 'offering' && actor.userId === convo.providerUserId) || host
    const window = Math.floor(Date.now() / 600_000)
    for (const r of recipients) {
      await enqueue(t, {
        userId: r.userId, kind: broadcast ? 'message.broadcast' : 'message.new',
        title: convo.kind === 'offering' || convo.kind === 'event' ? `${actor.displayName} in ${convo.title}` : `Message from ${actor.displayName}`,
        body: body.length > 160 ? `${body.slice(0, 157)}…` : body, link: `/messages/${conversationId}`,
        dedupeKey: broadcast ? `msg:${id}:${r.userId}` : `msg:${conversationId}:${r.userId}:${window}`,
      })
    }
    return { id, senderUserId: actor.userId, senderName: actor.displayName, body, createdAt: new Date(), mine: true }
  })
}

async function directThread(db: Db, providerId: string, providerUserId: string, otherUserId: string, title: string): Promise<string> {
  const existing = await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [providerId, otherUserId])
  if (existing) return existing.id
  return tx(async (t) => {
    await t.query(`INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, $4) ON CONFLICT DO NOTHING`,
      [newId('cnv'), providerId, otherUserId, title])
    const id = (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [providerId, otherUserId]))!.id
    await t.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING`, [id, providerUserId, otherUserId])
    return id
  })
}

export async function startWithClient(db: Db, actor: Actor & { providerId: string }, playerId: string): Promise<string> {
  const contact = await maybeOne<{ userId: string; name: string; playerName: string; status: string }>(db,
    `SELECT COALESCE(p.user_id, p.guardian_user_id) AS "userId", u.display_name AS name, p.display_name AS "playerName", c.status
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)
     WHERE c.provider_id = $1 AND c.player_id = $2`, [actor.providerId, playerId])
  if (!contact) throw fail.notFound('Student')
  if (contact.status !== 'active') throw fail.forbidden(MESSAGE_COPY.removedByCoach.replace('{name}', contact.playerName))
  return directThread(db, actor.providerId, actor.userId, contact.userId, contact.name)
}

export async function startWithProvider(db: Db, actor: Actor, providerId: string): Promise<string> {
  const provider = await maybeOne<{ userId: string; name: string }>(db,
    `SELECT pr.user_id AS "userId", u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id
     WHERE pr.id = $1 AND EXISTS (SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id
       WHERE c.provider_id = pr.id AND (p.user_id = $2 OR p.guardian_user_id = $2))`, [providerId, actor.userId])
  if (!provider) throw fail.forbidden('Book a lesson or join this coach’s students to message them.')
  await requireActiveStudent(db, actor, providerId, provider.userId, actor.userId)
  return directThread(db, providerId, provider.userId, actor.userId, actor.displayName)
}

export async function offeringThread(db: Db, providerId: string, offeringId: string): Promise<string> {
  const offering = await maybeOne<{ title: string }>(db, `SELECT title FROM offerings WHERE id = $1 AND provider_id = $2`, [offeringId, providerId])
  if (!offering) throw fail.notFound('Session series')
  await db.query(
    `INSERT INTO conversations (id, provider_id, kind, offering_id, title) VALUES ($1, $2, 'offering', $3, $4) ON CONFLICT (offering_id) DO NOTHING`,
    [newId('cnv'), providerId, offeringId, offering.title])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE offering_id = $1`, [offeringId]))!.id
  await syncOfferingMembers(db, id)
  return id
}

export async function eventThread(db: Db, eventId: string): Promise<string> {
  const event = await maybeOne<{ title: string; providerId: string }>(db, `SELECT title, creator_provider_id AS "providerId" FROM events WHERE id = $1`, [eventId])
  if (!event) throw fail.notFound('Event')
  await db.query(`INSERT INTO conversations (id, provider_id, kind, event_id, title) VALUES ($1, $2, 'event', $3, $4) ON CONFLICT DO NOTHING`,
    [newId('cnv'), event.providerId, eventId, event.title])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE event_id = $1 AND kind = 'event'`, [eventId]))!.id
  await syncEventMembers(db, id)
  return id
}

export async function eventFamilyThread(db: Db, registrationId: string): Promise<string> {
  const reg = await maybeOne<{ eventId: string; bookerId: string; title: string; providerId: string }>(db,
    `SELECT r.event_id AS "eventId", r.booked_by_user_id AS "bookerId", e.title, e.creator_provider_id AS "providerId"
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [registrationId])
  if (!reg) throw fail.notFound('Sign-up')
  await db.query(`INSERT INTO conversations (id, provider_id, kind, event_id, direct_user_id, title) VALUES ($1, $2, 'event_direct', $3, $4, $5) ON CONFLICT DO NOTHING`,
    [newId('cnv'), reg.providerId, reg.eventId, reg.bookerId, reg.title])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE event_id = $1 AND kind = 'event_direct' AND direct_user_id = $2`, [reg.eventId, reg.bookerId]))!.id
  await syncEventMembers(db, id)
  return id
}
