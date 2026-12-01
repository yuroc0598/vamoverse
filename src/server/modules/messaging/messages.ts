import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { isBlocked, requireNotBlocked } from '../clients/blocks'
import { MESSAGE_COPY } from '@/lib/format'
import { assignAliases } from './aliases'
import { groupSubtitles } from './subtitles'

type ThreadKind = 'direct' | 'offering' | 'event' | 'group'
export type ChatMode = 'chat' | 'announcement'

export interface Thread {
  id: string
  kind: ThreadKind
  title: string
  subtitle: string | null
  providerId: string
  mode: ChatMode | null
  question: boolean
  muted: boolean
  past: boolean
  lastMessageAt: Date | null
  lastMessage: string | null
  unread: number
  swipeLeft: 'delete' | 'mute' | 'unmute'
}

export interface Message { id: string; kind: 'text' | 'system'; body: string; createdAt: Date; mine: boolean; fromCoach: boolean; senderName: string; senderPhotoUrl: string | null; system: { kind: 'booked' | 'joined' } | null }

interface Person { playerId: string; name: string }

export interface ThreadView {
  id: string
  kind: ThreadKind
  title: string
  subtitle: string | null
  mode: ChatMode | null
  muted: boolean
  question: boolean
  blocked: boolean
  coach: boolean
  past: boolean
  cantSend: string | null
  replyPrivately: { providerId: string } | null
  people: Person[]
  bookThemIn: { players: Person[] } | null
  canBlock: boolean
}

export interface Convo {
  id: string
  kind: ThreadKind
  providerId: string
  providerUserId: string
  coachName: string
  title: string
  directUserId: string | null
  offeringId: string | null
  eventId: string | null
  groupId: string | null
  mode: ChatMode | null
}

const IN_GROUP = `(b.status IN ('confirmed','attended') OR (b.status = 'cancelled' AND s.status = 'cancelled'))`
const OPEN_REG = `(r.status = 'confirmed' OR (r.status = 'cancelled' AND e.status = 'cancelled'))`
const ACTIVE = (player: string, provider: string) => `EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = ${player} AND cl.provider_id = ${provider} AND cl.status = 'active')`
const UPCOMING_BOOKING = `b.status IN ('confirmed','invited','requested','held','offered') AND s.status = 'scheduled' AND s.starts_at > now()`
const UPCOMING_REG = `r.status IN ('held','confirmed','waitlisted','offered') AND e.status = 'published' AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > now()`
const LINKS = [/https?:\/\//i, /\bwww\s*\./i, /\b[a-z0-9-]{2,}\.[a-z]{2,}\b/i,
  /\b[a-z0-9-]{2,}\s*\.\s*(com|net|org|io|co|app|xyz|site|shop|store|online|info|biz|me|us|ly|gg|tv|link|club|top|live|pro)\b/i]
const hasLink = (body: string) => LINKS.some((re) => re.test(body))
const NOT_BLOCKED = `NOT EXISTS (SELECT 1 FROM provider_blocks bl JOIN conversations cb ON cb.provider_id = bl.provider_id WHERE cb.id = $1 AND bl.user_id = q.u)`
const GROUP_OFFERING = (o: string) => `${o}.kind IN ('group', 'semi_private')`
const SHOWN_SQL = `(cm.hidden_at IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.created_at > cm.hidden_at))`

const PAST_SQL = `CASE c.kind
    WHEN 'offering' THEN NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = c.offering_id AND s.status = 'scheduled' AND s.ends_at > now())
    WHEN 'event' THEN (SELECT e.status IN ('cancelled', 'completed') OR COALESCE((SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) < now(), false) FROM events e WHERE e.id = c.event_id)
    ELSE false END`
const HOST_SQL = (user: string) => `(${user} = pr.user_id OR (c.kind = 'event' AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = ${user} AND h.status = 'accepted')))`

function qualifyingSql(kind: ThreadKind): string | null {
  if (kind === 'offering') {
    return `SELECT b.booked_by_user_id AS u, max(b.created_at) AS since FROM conversations c
      JOIN bookings b ON b.offering_id = c.offering_id JOIN sessions s ON s.id = b.session_id
      WHERE c.id = $1 AND ${IN_GROUP} AND (${ACTIVE('b.player_id', 'c.provider_id')} OR ${UPCOMING_BOOKING}) GROUP BY 1`
  }
  if (kind === 'event') {
    return `SELECT h.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN event_hosts h ON h.event_id = c.event_id
      WHERE c.id = $1 AND h.status = 'accepted' AND h.user_id IS NOT NULL
      UNION ALL
      SELECT r.booked_by_user_id, max(r.created_at) FROM conversations c JOIN event_registrations r ON r.event_id = c.event_id JOIN events e ON e.id = r.event_id
      WHERE c.id = $1 AND ${OPEN_REG} AND (${ACTIVE('r.player_id', 'e.creator_provider_id')} OR ${UPCOMING_REG} OR e.status = 'cancelled') GROUP BY 1`
  }
  if (kind === 'group') {
    return `SELECT COALESCE(p.user_id, p.guardian_user_id) AS u, max(gm.added_at) AS since FROM conversations c
      JOIN student_group_members gm ON gm.group_id = c.group_id JOIN players p ON p.id = gm.player_id
      WHERE c.id = $1 AND (${ACTIVE('p.id', 'c.provider_id')} OR EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND ${UPCOMING_BOOKING})) GROUP BY 1`
  }
  return null
}

async function syncMembers(db: Db, conversationId: string, kind: ThreadKind): Promise<void> {
  const sql = qualifyingSql(kind)
  if (!sql) return
  const q = `SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
    UNION ALL ${sql}`
  await db.query(
    `UPDATE conversation_members SET left_at = now(), left_by_sync = true WHERE conversation_id = $1 AND left_at IS NULL
       AND user_id NOT IN (SELECT u FROM (${q}) q WHERE u IS NOT NULL AND ${NOT_BLOCKED})`, [conversationId])
  await db.query(`INSERT INTO conversation_members (conversation_id, user_id) SELECT DISTINCT $1, u FROM (${q}) q WHERE u IS NOT NULL AND ${NOT_BLOCKED} ON CONFLICT DO NOTHING`, [conversationId])
  await assignAliases(db, conversationId)
  await db.query(
    `UPDATE conversation_members m SET left_at = NULL, left_by_sync = false FROM (SELECT u, max(since) AS since FROM (${q}) q WHERE ${NOT_BLOCKED} GROUP BY u) q
     WHERE m.conversation_id = $1 AND m.user_id = q.u AND m.left_at IS NOT NULL AND (m.left_by_sync OR q.since > m.left_at)`, [conversationId])
}

const CONVO_SQL = `SELECT c.id, c.kind, c.provider_id AS "providerId", pr.user_id AS "providerUserId", pu.display_name AS "coachName", c.title,
    c.direct_user_id AS "directUserId", c.offering_id AS "offeringId", c.event_id AS "eventId", c.group_id AS "groupId", c.mode
  FROM conversations c JOIN providers pr ON pr.id = c.provider_id JOIN users pu ON pu.id = pr.user_id`

async function loadConvo(db: Db, conversationId: string): Promise<Convo | null> {
  return maybeOne<Convo>(db, `${CONVO_SQL} WHERE c.id = $1`, [conversationId])
}

async function requireMember(db: Db, actor: Actor, conversationId: string): Promise<Convo & { muted: boolean }> {
  const convo = await loadConvo(db, conversationId)
  if (!convo) throw fail.notFound('Conversation')
  await syncMembers(db, convo.id, convo.kind)
  const member = await maybeOne<{ muted: boolean }>(db,
    `SELECT muted_at IS NOT NULL AS muted FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [conversationId, actor.userId])
  if (!member) throw fail.notFound('Conversation')
  return { ...convo, muted: member.muted }
}

async function isHost(db: Db, convo: Convo, userId: string): Promise<boolean> {
  if (userId === convo.providerUserId) return true
  if (convo.kind !== 'event') return false
  return Boolean(await maybeOne(db, `SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'`, [convo.eventId, userId]))
}

interface Standing { clientRows: number; activeRows: number; upcoming: boolean }

async function standing(db: Db, providerId: string, userId: string): Promise<Standing> {
  return (await maybeOne<Standing>(db,
    `SELECT count(*)::int AS "clientRows", count(*) FILTER (WHERE c.status = 'active')::int AS "activeRows",
       EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.provider_id = $1 AND b.booked_by_user_id = $2 AND ${UPCOMING_BOOKING})
       OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE e.creator_provider_id = $1 AND r.booked_by_user_id = $2 AND ${UPCOMING_REG}) AS upcoming
     FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2)`, [providerId, userId]))!
}

const removed = (s: Standing) => !s.upcoming && s.clientRows > 0 && s.activeRows === 0

async function removedName(db: Db, providerId: string, userId: string): Promise<string> {
  const row = await maybeOne<{ name: string }>(db,
    `SELECT COALESCE((SELECT p.display_name FROM clients c JOIN players p ON p.id = c.player_id
        WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY p.display_name LIMIT 1),
       (SELECT display_name FROM users WHERE id = $2)) AS name`, [providerId, userId])
  return row?.name ?? ''
}

async function coachReplied(db: Db, convo: Convo): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1`, [convo.id, convo.providerUserId]))
}

async function askedCount(db: Db, convo: Convo): Promise<number> {
  return (await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND sender_user_id = $2`, [convo.id, convo.directUserId]))!.n
}

async function sendBlocker(db: Db, actor: Actor, convo: Convo): Promise<string | null> {
  if (convo.kind !== 'direct') {
    if (actor.userId !== convo.providerUserId && await isBlocked(db, convo.providerId, actor.userId)) return MESSAGE_COPY.blocked.replace('{coach}', convo.coachName)
    if (convo.mode === 'announcement' && !(await isHost(db, convo, actor.userId))) return MESSAGE_COPY.announcement.replace('{coach}', convo.coachName)
    return null
  }
  const familyUserId = convo.directUserId!
  const coachSide = actor.userId === convo.providerUserId
  if (await isBlocked(db, convo.providerId, familyUserId)) {
    if (!coachSide) return MESSAGE_COPY.blocked.replace('{coach}', convo.coachName)
    const name = (await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [familyUserId]))?.name ?? ''
    return MESSAGE_COPY.youBlocked.replace('{name}', name)
  }
  const s = await standing(db, convo.providerId, familyUserId)
  if (removed(s)) {
    return coachSide ? MESSAGE_COPY.removedByCoach.replace('{name}', await removedName(db, convo.providerId, familyUserId))
      : MESSAGE_COPY.removedStudent.replace('{coach}', convo.coachName)
  }
  if (coachSide || s.clientRows > 0) return null
  if (!actor.phoneVerified) return MESSAGE_COPY.verifyPhone
  if (await coachReplied(db, convo)) return null
  return await askedCount(db, convo) >= 3 ? MESSAGE_COPY.askLimit.replace('{coach}', convo.coachName) : null
}

const QUESTION_SQL = `(c.kind = 'direct' AND NOT EXISTS (SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id
  WHERE cl.provider_id = c.provider_id AND (p.user_id = c.direct_user_id OR p.guardian_user_id = c.direct_user_id)))`

async function ensureGroupThreads(db: Db, userId: string): Promise<void> {
  const missing = await db.query<{ offeringId: string | null; eventId: string | null }>(
    `SELECT o.id AS "offeringId", NULL AS "eventId" FROM offerings o JOIN providers pr ON pr.id = o.provider_id
     WHERE ${GROUP_OFFERING('o')} AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.offering_id = o.id)
       AND EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = o.id AND ${IN_GROUP}
         AND (b.booked_by_user_id = $1 OR pr.user_id = $1))
     UNION ALL
     SELECT NULL, e.id FROM events e JOIN providers pr ON pr.id = e.creator_provider_id
     WHERE e.status <> 'draft' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.event_id = e.id AND c.kind = 'event')
       AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND ${OPEN_REG}
         AND (r.booked_by_user_id = $1 OR pr.user_id = $1))`, [userId])
  for (const m of missing) {
    if (m.offeringId) {
      const o = (await maybeOne<{ providerId: string }>(db, `SELECT provider_id AS "providerId" FROM offerings WHERE id = $1`, [m.offeringId]))!
      await offeringThread(db, o.providerId, m.offeringId)
    } else await eventThread(db, m.eventId!)
  }
}

export async function listThreads(db: Db, actor: Actor): Promise<Thread[]> {
  await ensureGroupThreads(db, actor.userId)
  const synced = await db.query<{ id: string; kind: ThreadKind }>(
    `SELECT DISTINCT c.id, c.kind FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE
       (c.kind = 'offering' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.offering_id = c.offering_id AND b.booked_by_user_id = $1)))
       OR (c.kind = 'event' AND (EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $1 AND h.status = 'accepted')
         OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = c.event_id AND r.booked_by_user_id = $1)))
       OR (c.kind = 'group' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id
         WHERE gm.group_id = c.group_id AND (p.user_id = $1 OR p.guardian_user_id = $1))))`, [actor.userId])
  for (const t of synced) await syncMembers(db, t.id, t.kind)
  const rows = await db.query<Omit<Thread, 'title' | 'subtitle'> & { title: string; providerUserId: string; coachName: string; directName: string | null }>(
    `SELECT c.id, c.kind, c.provider_id AS "providerId", c.title, c.mode, c.last_message_at AS "lastMessageAt",
       pu.display_name AS "coachName", du.display_name AS "directName", pr.user_id AS "providerUserId",
       ${QUESTION_SQL} AS question, cm.muted_at IS NOT NULL AS muted, ${PAST_SQL} AS past,
       (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS "lastMessage",
       GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = c.id AND m.kind = 'text' AND m.sender_user_id <> $1
          AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int, CASE WHEN cm.marked_unread THEN 1 ELSE 0 END) AS unread
     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id
     JOIN providers pr ON pr.id = c.provider_id JOIN users pu ON pu.id = pr.user_id LEFT JOIN users du ON du.id = c.direct_user_id
     WHERE cm.user_id = $1 AND cm.left_at IS NULL AND (c.kind <> 'direct' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id))
       AND ${SHOWN_SQL}
     ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC`, [actor.userId])
  const subtitles = await groupSubtitles(db, rows.map((r) => r.id))
  return rows.map(({ providerUserId, coachName, directName, ...r }) => ({
    ...r, title: r.kind !== 'direct' ? r.title : actor.userId === providerUserId ? directName ?? r.title : coachName,
    subtitle: subtitles.get(r.id) ?? null, swipeLeft: r.kind === 'direct' || r.past ? 'delete' : r.muted ? 'unmute' : 'mute',
  }))
}

export async function unreadCount(db: Db, userId: string): Promise<number> {
  return (await maybeOne<{ n: number }>(db,
    `SELECT COALESCE(sum(GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = cm.conversation_id AND m.kind = 'text' AND m.sender_user_id <> $1
         AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int, CASE WHEN cm.marked_unread THEN 1 ELSE 0 END)), 0)::int AS n
     FROM conversation_members cm WHERE cm.user_id = $1 AND cm.left_at IS NULL AND cm.muted_at IS NULL`, [userId]))!.n
}

async function sourcePlayers(db: Db, convo: Convo, userId: string): Promise<Person[]> {
  const where = convo.kind === 'offering'
    ? `p.id IN (SELECT b.player_id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $2 AND ${IN_GROUP})`
    : convo.kind === 'event'
      ? `p.id IN (SELECT r.player_id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $2 AND ${OPEN_REG})`
      : `p.id IN (SELECT player_id FROM student_group_members WHERE group_id = $2)`
  return db.query(`SELECT p.id AS "playerId", p.display_name AS name FROM players p
    WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND ${where} ORDER BY p.display_name`, [userId, convo.offeringId ?? convo.eventId ?? convo.groupId])
}

async function familyPlayers(db: Db, providerId: string, userId: string, activeOnly: boolean): Promise<Person[]> {
  return db.query<Person>(
    `SELECT p.id AS "playerId", p.display_name AS name FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) AND (NOT $3 OR c.status = 'active')
     ORDER BY p.guardian_user_id IS NOT NULL, p.display_name`, [providerId, userId, activeOnly])
}

export async function bookThemIn(db: Db, convo: Convo): Promise<{ players: Person[] } | null> {
  if (convo.kind !== 'direct') return null
  const players = await familyPlayers(db, convo.providerId, convo.directUserId!, true)
  return players.length ? { players } : null
}

interface Shown { mine: boolean; host: boolean; showName: boolean; alias: string | null; name: string; photoUrl: string | null }

const visible = (viewerHost: boolean, s: Shown) => viewerHost || s.host || s.showName || s.mine

function memberLabel(viewerHost: boolean, s: Shown): string {
  return visible(viewerHost, s) ? s.name : s.alias ?? MESSAGE_COPY.memberNoName
}

const memberPhoto = (viewerHost: boolean, s: Shown) => (visible(viewerHost, s) ? s.photoUrl : null)

export async function readThread(db: Db, actor: Actor, conversationId: string): Promise<{ thread: ThreadView; messages: Message[] }> {
  const convo = await requireMember(db, actor, conversationId)
  const direct = convo.kind === 'direct'
  const viewerHost = await isHost(db, convo, actor.userId)
  const rows = await db.query<{ id: string; kind: 'text' | 'system'; body: string; createdAt: Date; mine: boolean; host: boolean; showName: boolean; alias: string | null; name: string | null; photoUrl: string | null; systemKind: 'booked' | 'joined' | null }>(
    `SELECT * FROM (SELECT m.id, m.kind, m.body, m.created_at AS "createdAt", COALESCE(m.sender_user_id = $2, false) AS mine,
       COALESCE(${HOST_SQL('m.sender_user_id')}, false) AS host, COALESCE(sm.show_name, false) AS "showName", sm.alias, u.display_name AS name,
       u.avatar_url AS "photoUrl", m.system_kind AS "systemKind"
       FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
       LEFT JOIN users u ON u.id = m.sender_user_id LEFT JOIN conversation_members sm ON sm.conversation_id = m.conversation_id AND sm.user_id = m.sender_user_id
       WHERE m.conversation_id = $1 ORDER BY m.created_at DESC LIMIT 200) recent ORDER BY "createdAt"`, [conversationId, actor.userId])
  const messages: Message[] = rows.map((r) => {
    const shown = { ...r, name: r.name ?? '' }
    return {
      id: r.id, kind: r.kind, body: r.body, createdAt: r.createdAt, mine: r.mine, fromCoach: r.host,
      senderName: r.kind === 'system' ? '' : direct ? shown.name : memberLabel(viewerHost, shown),
      senderPhotoUrl: r.kind === 'system' ? null : direct ? r.photoUrl : memberPhoto(viewerHost, shown),
      system: r.systemKind ? { kind: r.systemKind } : null,
    }
  })
  await db.query(`UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  const extra = (await maybeOne<{ directName: string | null; past: boolean }>(db,
    `SELECT du.display_name AS "directName", ${PAST_SQL} AS past FROM conversations c LEFT JOIN users du ON du.id = c.direct_user_id WHERE c.id = $1`, [conversationId]))!
  const coach = actor.userId === convo.providerUserId
  const blocked = direct && await isBlocked(db, convo.providerId, convo.directUserId!)
  const question = direct && (await standing(db, convo.providerId, convo.directUserId!)).clientRows === 0
  return {
    thread: {
      id: convo.id, kind: convo.kind, mode: convo.mode, muted: convo.muted, question, blocked, coach, past: extra.past,
      title: !direct ? convo.title : coach ? extra.directName ?? convo.title : convo.coachName,
      subtitle: (await groupSubtitles(db, [convo.id])).get(convo.id) ?? null,
      cantSend: await sendBlocker(db, actor, convo),
      replyPrivately: !direct && convo.mode === 'announcement' && !viewerHost ? { providerId: convo.providerId } : null,
      people: direct && coach ? await familyPlayers(db, convo.providerId, convo.directUserId!, false) : [],
      bookThemIn: coach && !blocked ? await bookThemIn(db, convo) : null,
      canBlock: direct && coach,
    },
    messages,
  }
}

function preview(body: string): string {
  return body.length > 160 ? `${body.slice(0, 157)}…` : body
}

export async function sendMessage(db: Db, actor: Actor, conversationId: string, body: string): Promise<Message> {
  const convo = await requireMember(db, actor, conversationId)
  const blocker = await sendBlocker(db, actor, convo)
  if (blocker) throw fail.forbidden(blocker)
  if (convo.kind === 'direct' && actor.userId !== convo.providerUserId && hasLink(body)
    && (await standing(db, convo.providerId, actor.userId)).clientRows === 0 && !(await coachReplied(db, convo))) {
    throw fail.forbidden(MESSAGE_COPY.askLinks.replace('{coach}', convo.coachName))
  }
  const id = newId('msg')
  return tx(async (t) => {
    await t.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body) VALUES ($1, $2, $3, $4)`, [id, conversationId, actor.userId, body])
    await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [conversationId])
    await t.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
    const host = await isHost(t, convo, actor.userId)
    const me = (await maybeOne<{ alias: string | null; showName: boolean; photoUrl: string | null }>(t,
      `SELECT m.alias, m.show_name AS "showName", u.avatar_url AS "photoUrl" FROM conversation_members m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = $1 AND m.user_id = $2`, [conversationId, actor.userId]))!
    const recipients = await t.query<{ userId: string; host: boolean }>(
      `SELECT m.user_id AS "userId", ${HOST_SQL('m.user_id')} AS host FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
       JOIN providers pr ON pr.id = c.provider_id WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL AND m.muted_at IS NULL`,
      [conversationId, actor.userId])
    const broadcast = convo.kind !== 'direct' && convo.mode === 'announcement' && host
    const link = `/messages/${conversationId}`
    for (const r of recipients) {
      const name = convo.kind === 'direct' ? actor.displayName : memberLabel(r.host, { ...me, mine: false, host, name: actor.displayName })
      const title = convo.kind === 'direct' ? MESSAGE_COPY.from.replace('{name}', name) : MESSAGE_COPY.fromIn.replace('{name}', name).replace('{title}', convo.title)
      const emailed = await maybeOne(t,
        `SELECT 1 FROM notifications WHERE user_id = $1 AND link = $2 AND email_status <> 'skipped' AND created_at > now() - interval '10 minutes'`, [r.userId, link])
      await enqueue(t, {
        userId: r.userId, kind: broadcast ? 'message.broadcast' : 'message.new', title, body: preview(body),
        link, dedupeKey: `msg:${id}:${r.userId}`, ...(emailed ? { email: false as const } : {}),
      })
    }
    return { id, kind: 'text' as const, body, createdAt: new Date(), mine: true, fromCoach: host, senderName: actor.displayName, senderPhotoUrl: me.photoUrl, system: null }
  })
}

export async function directThread(db: Db, providerId: string, familyUserId: string): Promise<string> {
  const find = () => maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [providerId, familyUserId])
  const names = (await maybeOne<{ title: string; providerUserId: string }>(db,
    `SELECT u.display_name AS title, pr.user_id AS "providerUserId" FROM users u, providers pr WHERE u.id = $2 AND pr.id = $1`, [providerId, familyUserId]))!
  if (!(await find())) {
    await db.query(`INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, $4) ON CONFLICT DO NOTHING`,
      [newId('cnv'), providerId, familyUserId, names.title])
  }
  const id = (await find())!.id
  await db.query(
    `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL`, [id, names.providerUserId, familyUserId])
  return id
}

async function familyUserOf(db: Db, playerId: string): Promise<string> {
  return (await maybeOne<{ userId: string }>(db, `SELECT COALESCE(guardian_user_id, user_id) AS "userId" FROM players WHERE id = $1`, [playerId]))!.userId
}

export async function startWithClient(db: Db, actor: Actor & { providerId: string }, playerId: string): Promise<string> {
  const row = await maybeOne<{ status: string }>(db, `SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [actor.providerId, playerId])
  if (!row) throw fail.notFound('Student')
  const threadId = await directThread(db, actor.providerId, await familyUserOf(db, playerId))
  if (row.status !== 'active') {
    const blocker = await sendBlocker(db, actor, (await loadConvo(db, threadId))!)
    if (blocker) throw fail.forbidden(blocker)
  }
  return threadId
}

export async function startWithProvider(db: Db, actor: Actor, providerId: string): Promise<string> {
  const provider = await maybeOne<{ userId: string; name: string }>(db,
    `SELECT pr.user_id AS "userId", u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!provider) throw fail.notFound('Coach')
  if (provider.userId === actor.userId) throw fail.badRequest(MESSAGE_COPY.ownPage)
  await requireNotBlocked(db, providerId, actor.userId)
  const s = await standing(db, providerId, actor.userId)
  if (removed(s)) throw fail.forbidden(MESSAGE_COPY.removedStudent.replace('{coach}', provider.name))
  if (s.clientRows === 0 && !actor.phoneVerified) throw fail.forbidden(MESSAGE_COPY.verifyPhone)
  return directThread(db, providerId, actor.userId)
}

export async function startForRegistration(db: Db, actor: Actor, registrationId: string): Promise<string> {
  const reg = await maybeOne<{ providerId: string; bookerId: string }>(db,
    `SELECT e.creator_provider_id AS "providerId", r.booked_by_user_id AS "bookerId" FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [registrationId])
  if (!reg || reg.providerId !== actor.providerId) throw fail.notFound('Sign-up')
  return directThread(db, reg.providerId, reg.bookerId)
}

async function groupConvo(db: Db, insert: { kind: ThreadKind; providerId: string; title: string; mode: ChatMode; column: 'offering_id' | 'event_id' | 'group_id'; value: string }): Promise<string> {
  await db.query(
    `INSERT INTO conversations (id, provider_id, kind, ${insert.column}, title, mode) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [newId('cnv'), insert.providerId, insert.kind, insert.value, insert.title, insert.mode])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE ${insert.column} = $1 AND kind = $2`, [insert.value, insert.kind]))!.id
  await syncMembers(db, id, insert.kind)
  return id
}

export async function offeringThread(db: Db, providerId: string, offeringId: string): Promise<string> {
  const offering = await maybeOne<{ title: string; audience: string }>(db,
    `SELECT o.title, o.audience FROM offerings o WHERE o.id = $1 AND o.provider_id = $2 AND ${GROUP_OFFERING('o')}`, [offeringId, providerId])
  if (!offering) throw fail.notFound('Group')
  return groupConvo(db, { kind: 'offering', providerId, title: offering.title, mode: offering.audience === 'juniors' ? 'announcement' : 'chat', column: 'offering_id', value: offeringId })
}

export async function eventThread(db: Db, eventId: string): Promise<string> {
  const event = await maybeOne<{ title: string; providerId: string; audience: string; kind: string }>(db,
    `SELECT title, creator_provider_id AS "providerId", audience, kind FROM events WHERE id = $1`, [eventId])
  if (!event) throw fail.notFound('Event')
  const mode: ChatMode = event.audience === 'juniors' ? 'announcement' : 'chat'
  return groupConvo(db, { kind: 'event', providerId: event.providerId, title: event.title, mode, column: 'event_id', value: eventId })
}

export async function groupThread(db: Db, providerId: string, groupId: string): Promise<string> {
  const group = await maybeOne<{ name: string; juniors: boolean }>(db,
    `SELECT g.name, EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id WHERE gm.group_id = g.id AND p.guardian_user_id IS NOT NULL) AS juniors
     FROM student_groups g WHERE g.id = $1 AND g.provider_id = $2`, [groupId, providerId])
  if (!group) throw fail.notFound('Group')
  return groupConvo(db, { kind: 'group', providerId, title: group.name, mode: group.juniors ? 'announcement' : 'chat', column: 'group_id', value: groupId })
}

export interface Member { label: string; photoUrl: string | null; me: boolean; coach: boolean; players?: Person[] }

async function leaveBlocker(db: Db, convo: Convo, userId: string): Promise<string | null> {
  if (convo.kind === 'offering') {
    const booked = await maybeOne(db,
      `SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.booked_by_user_id = $2
         AND b.status IN ('confirmed','invited','requested') AND s.status = 'scheduled' AND s.ends_at > now()`, [convo.offeringId, userId])
    return booked ? MESSAGE_COPY.leaveBooked : null
  }
  if (convo.kind === 'event') {
    const booked = await maybeOne(db,
      `SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $1 AND r.booked_by_user_id = $2
         AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status = 'published'
         AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > now()`, [convo.eventId, userId])
    return booked ? MESSAGE_COPY.leaveBooked : null
  }
  return null
}

export async function listMembers(db: Db, actor: Actor, conversationId: string): Promise<{ members: Member[]; muted: boolean; showName: boolean; canLeave: boolean; leaveReason: string | null }> {
  const convo = await requireMember(db, actor, conversationId)
  const viewerHost = await isHost(db, convo, actor.userId)
  const rows = await db.query<{ userId: string; name: string; host: boolean; showName: boolean; alias: string | null; photoUrl: string | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, ${HOST_SQL('u.id')} AS host, m.show_name AS "showName", m.alias, u.avatar_url AS "photoUrl"
     FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL ORDER BY ${HOST_SQL('u.id')} DESC, m.joined_at, u.id`, [conversationId])
  const members: Member[] = []
  for (const r of rows) {
    const me = r.userId === actor.userId
    const shown = { ...r, mine: me }
    const member: Member = convo.kind === 'direct' ? { label: r.name, photoUrl: r.photoUrl, me, coach: r.host }
      : { label: memberLabel(viewerHost, shown), photoUrl: memberPhoto(viewerHost, shown), me, coach: r.host }
    if (viewerHost && !r.host) member.players = convo.kind === 'direct' ? await familyPlayers(db, convo.providerId, r.userId, false) : await sourcePlayers(db, convo, r.userId)
    members.push(member)
  }
  const leaveReason = convo.kind === 'direct' || viewerHost ? null : await leaveBlocker(db, convo, actor.userId)
  const showName = rows.find((r) => r.userId === actor.userId)?.showName ?? false
  return { members, muted: convo.muted, showName, canLeave: convo.kind !== 'direct' && !viewerHost && !leaveReason, leaveReason }
}

export async function setShowName(db: Db, actor: Actor, conversationId: string, show: boolean): Promise<void> {
  const convo = await requireMember(db, actor, conversationId)
  if (convo.kind === 'direct') throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  await db.query(`UPDATE conversation_members SET show_name = $3 WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId, show])
}

export async function setMuted(db: Db, actor: Actor, conversationId: string, muted: boolean): Promise<void> {
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET muted_at = CASE WHEN $3 THEN now() END WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId, muted])
}

export async function setUnread(db: Db, actor: Actor, conversationId: string, unread: boolean): Promise<void> {
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET marked_unread = $3, last_read_at = CASE WHEN $3 THEN last_read_at ELSE now() END WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.userId, unread])
}

export async function hideThread(db: Db, actor: Actor, conversationId: string): Promise<void> {
  const convo = await requireMember(db, actor, conversationId)
  if (convo.kind !== 'direct') {
    const past = (await maybeOne<{ past: boolean }>(db, `SELECT ${PAST_SQL} AS past FROM conversations c WHERE c.id = $1`, [conversationId]))!.past
    if (!past) throw fail.conflict(MESSAGE_COPY.cantHide, { reason: 'group_current' })
  }
  await db.query(`UPDATE conversation_members SET hidden_at = clock_timestamp(), marked_unread = false, last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
}

export async function leaveThread(db: Db, actor: Actor, conversationId: string): Promise<void> {
  const convo = await requireMember(db, actor, conversationId)
  if (convo.kind === 'direct' || await isHost(db, convo, actor.userId)) throw fail.badRequest(MESSAGE_COPY.cantLeave)
  const reason = await leaveBlocker(db, convo, actor.userId)
  if (reason) throw fail.conflict(reason)
  await db.query(`UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
}

export async function requireCoachThread(db: Db, actor: Actor, conversationId: string): Promise<Convo> {
  const convo = await requireMember(db, actor, conversationId)
  if (actor.userId !== convo.providerUserId) throw fail.forbidden()
  return convo
}

export async function setMode(db: Db, actor: Actor, conversationId: string, mode: ChatMode): Promise<void> {
  const convo = await requireCoachThread(db, actor, conversationId)
  if (convo.kind === 'direct') throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  await db.query(`UPDATE conversations SET mode = $2 WHERE id = $1`, [conversationId, mode])
}
