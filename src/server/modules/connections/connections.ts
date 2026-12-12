import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enforceRateLimit } from '../../ratelimit'
import type { Actor } from '../users/accounts'
import { enqueue } from '../notifications/outbox'
import { blockUser, eitherBlocked, lockBlockPair } from '../clients/blocks'
import { canSee } from '../discovery/players'
import { oneToOneThread } from '../messaging/messages'
import { CONNECT_COPY, PLAYERS_COPY } from '@/lib/format'
import { businessNow } from '../../business-clock'

type Source = 'booking' | 'invite' | 'request' | 'phone_invite'
export type ConnectionState = 'connected' | 'sent' | 'received' | null

const ordered = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a])
const first = (name: string) => name.trim().split(/\s+/)[0] || name
const LIVE_DAYS = 30
const liveCutoff = () => new Date(businessNow().getTime() - LIVE_DAYS * 86_400_000)
const LIVE = (r: string, at: number) => `${r}created_at > $${at}::timestamptz`

async function connect(db: Db, a: string, b: string, source: Source): Promise<{ created: boolean }> {
  if (a === b) return { created: false }
  const rows = await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING user_a`, [...ordered(a, b), source])
  if (rows.length) {
    await db.query(`UPDATE connection_requests SET status = 'accepted', decided_at = now()
      WHERE status = 'pending' AND LEAST(from_user_id, to_user_id) = $1 AND GREATEST(from_user_id, to_user_id) = $2`, ordered(a, b))
  }
  return { created: rows.length > 0 }
}

export async function isConnected(db: Db, a: string, b: string): Promise<boolean> {
  if (a === b) return true
  return Boolean(await maybeOne(db, `SELECT 1 FROM connections WHERE user_a = $1 AND user_b = $2`, ordered(a, b)))
}

export async function connectClient(db: Db, providerId: string, playerId: string, source: Source): Promise<void> {
  const r = await maybeOne<{ coach: string; adult: string }>(db,
    `SELECT pr.user_id AS coach, COALESCE(p.guardian_user_id, p.user_id) AS adult FROM providers pr, players p WHERE pr.id = $1 AND p.id = $2`, [providerId, playerId])
  if (r) await connect(db, r.coach, r.adult, source)
}

export async function requireConnectedPlayer(db: Db, providerId: string, playerId: string): Promise<void> {
  const r = await maybeOne<{ coach: string; adult: string; name: string }>(db,
    `SELECT pr.user_id AS coach, COALESCE(p.guardian_user_id, p.user_id) AS adult, u.display_name AS name
     FROM providers pr, players p JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id) WHERE pr.id = $1 AND p.id = $2 AND p.removed_at IS NULL`, [providerId, playerId])
  if (!r) throw fail.notFound('Player')
  if (!(await isConnected(db, r.coach, r.adult))) throw notConnected(r.name)
}

export const notConnected = (name: string) => fail.forbidden(CONNECT_COPY.notConnected.replace('{name}', name), { reason: 'not_connected' })

export async function connectionStates(db: Db, userId: string, others: string[]): Promise<Map<string, ConnectionState>> {
  const states = new Map<string, ConnectionState>(others.map((o) => [o, null]))
  if (!others.length) return states
  const rows = await db.query<{ other: string; state: Exclude<ConnectionState, null> }>(
    `SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS other, 'connected' AS state FROM connections
       WHERE (user_a = $1 AND user_b = ANY($2)) OR (user_b = $1 AND user_a = ANY($2))
     UNION ALL
     SELECT to_user_id, 'sent' FROM connection_requests
       WHERE from_user_id = $1 AND to_user_id = ANY($2) AND status IN ('pending', 'declined') AND ${LIVE('', 3)}
     UNION ALL
     SELECT from_user_id, 'received' FROM connection_requests WHERE to_user_id = $1 AND from_user_id = ANY($2) AND status = 'pending' AND ${LIVE('', 3)}`, [userId, others, liveCutoff()])
  const rank = { connected: 3, received: 2, sent: 1 }
  for (const r of rows) {
    const now = states.get(r.other)
    if (!now || rank[r.state] > rank[now]) states.set(r.other, r.state)
  }
  return states
}

async function openRequestBetween(db: Db, from: string, to: string): Promise<{ id: string; mine: boolean } | null> {
  return maybeOne(db, `SELECT id, from_user_id = $1 AS mine FROM connection_requests
     WHERE ((from_user_id = $1 AND to_user_id = $2 AND status IN ('pending', 'declined')) OR (from_user_id = $2 AND to_user_id = $1 AND status = 'pending'))
       AND ${LIVE('', 3)}
     ORDER BY created_at DESC, id DESC LIMIT 1`, [from, to, liveCutoff()])
}

export async function requestConnection(db: Db, actor: Actor, userId: string, note: string | null): Promise<{ requestId: string; state: 'sent' }> {
  if (!actor.phoneVerified) throw fail.forbidden(CONNECT_COPY.verifyPhone, { reason: 'phone_not_verified' })
  if (userId === actor.userId) throw fail.badRequest(CONNECT_COPY.self)
  const target = await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1 AND onboarded_at IS NOT NULL`, [userId])
  if (!target) throw fail.notFound('Person')
  if (await isConnected(db, actor.userId, userId)) throw fail.conflict(CONNECT_COPY.already.replace('{name}', target.name), { reason: 'connected' })
  if (!(await canSee(db, actor, userId))) throw fail.notFound('Person')
  const alreadyAsked = () => fail.conflict(CONNECT_COPY.theyAsked.replace('{name}', target.name), { reason: 'they_asked' })
  const open = await openRequestBetween(db, actor.userId, userId)
  if (open && !open.mine) throw alreadyAsked()
  if (open) return { requestId: open.id, state: 'sent' }
  await enforceConnectionRequestLimit(db, actor.userId)
  const id = await tx(async (t) => {
    await lockBlockPair(t, actor.userId, userId)
    if (!(await canSee(t, actor, userId))) throw fail.notFound('Person')
    return insertConnectionRequest(t, actor, userId, note)
  })
  if (id) return { requestId: id, state: 'sent' }
  const raced = await openRequestBetween(db, actor.userId, userId)
  if (raced && !raced.mine) throw alreadyAsked()
  if (raced) return { requestId: raced.id, state: 'sent' }
  throw fail.conflict(CONNECT_COPY.already.replace('{name}', target.name), { reason: 'connected' })
}

export function enforceConnectionRequestLimit(db: Db, userId: string): Promise<void> {
  return enforceRateLimit(db, `connections.request:${userId}`, 20, 86_400)
}

export async function insertConnectionRequest(t: Db, actor: Actor, userId: string, note: string | null): Promise<string | null> {
  const id = newId('crq')
  await t.query(`UPDATE connection_requests SET status = 'expired', decided_at = now()
    WHERE status = 'pending' AND NOT ${LIVE('', 3)} AND LEAST(from_user_id, to_user_id) = $1 AND GREATEST(from_user_id, to_user_id) = $2`, [...ordered(actor.userId, userId), liveCutoff()])
  const inserted = await maybeOne(t, `INSERT INTO connection_requests (id, from_user_id, to_user_id, note) VALUES ($1, $2, $3, $4)
    ON CONFLICT DO NOTHING RETURNING id`, [id, actor.userId, userId, note])
  if (!inserted) return null
  await enqueue(t, {
    userId, kind: 'connection.request', title: CONNECT_COPY.requestTitle.replace('{name}', actor.displayName),
    body: note ?? CONNECT_COPY.requestBody, link: '/messages?filter=requests', dedupeKey: `connection.request:${id}`,
  })
  return id
}

async function incoming(t: Db, actor: Actor, requestId: string, options?: { lockPair: true }): Promise<{ id: string; fromUserId: string; fromName: string }> {
  const where = `r.id = $1 AND r.to_user_id = $2 AND r.status = 'pending' AND ${LIVE('r.', 3)}`
  const args: unknown[] = [requestId, actor.userId, liveCutoff()]
  if (options?.lockPair) {
    const pending = await maybeOne<{ sender: string }>(t, `SELECT r.from_user_id AS sender FROM connection_requests r WHERE ${where}`, args)
    if (!pending) throw fail.notFound('Request')
    await lockBlockPair(t, actor.userId, pending.sender)
  }
  const r = await maybeOne<{ id: string; fromUserId: string; fromName: string }>(t,
    `SELECT r.id, r.from_user_id AS "fromUserId", u.display_name AS "fromName" FROM connection_requests r JOIN users u ON u.id = r.from_user_id
     WHERE ${where} FOR UPDATE OF r`, args)
  if (!r) throw fail.notFound('Request')
  return r
}

export async function acceptRequest(db: Db, actor: Actor, requestId: string): Promise<{ threadId: string }> {
  return tx(async (t) => {
    const r = await incoming(t, actor, requestId, { lockPair: true })
    if (await eitherBlocked(t, actor.userId, r.fromUserId)) throw fail.notFound('Request')
    await t.query(`UPDATE connection_requests SET status = 'accepted', decided_at = now() WHERE id = $1`, [r.id])
    await connect(t, actor.userId, r.fromUserId, 'request')
    const threadId = await oneToOneThread(t, actor.userId, r.fromUserId)
    if (!(await maybeOne(t, `SELECT 1 FROM messages WHERE conversation_id = $1`, [threadId]))) {
      const body = CONNECT_COPY.sysConnected.replace('{a}', first(r.fromName)).replace('{b}', first(actor.displayName))
      await t.query(`INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ($1, $2, $3, 'system', 'connected')`, [newId('msg'), threadId, body])
      await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [threadId])
    }
    await enqueue(t, {
      userId: r.fromUserId, kind: 'connection.accepted', title: CONNECT_COPY.acceptedTitle.replace('{name}', actor.displayName),
      body: CONNECT_COPY.acceptedBody, link: `/messages/${threadId}`, dedupeKey: `connection.accepted:${r.id}`,
    })
    return { threadId }
  })
}

async function markDeclined(t: Db, requestId: string): Promise<void> {
  await t.query(`UPDATE connection_requests SET status = 'declined', decided_at = now() WHERE id = $1`, [requestId])
}

export async function declineRequest(db: Db, actor: Actor, requestId: string): Promise<void> {
  await tx(async (t) => {
    const r = await incoming(t, actor, requestId)
    await markDeclined(t, r.id)
  })
}

export async function blockRequest(db: Db, actor: Actor, requestId: string, report: { reason: string | null } | null): Promise<void> {
  await tx(async (t) => {
    const r = await incoming(t, actor, requestId, { lockPair: true })
    await markDeclined(t, r.id)
    if (report) {
      await t.query(`INSERT INTO message_reports (id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4)`, [newId('rpt'), actor.userId, r.fromUserId, report.reason || null])
    }
    await blockUser(t, actor.userId, r.fromUserId)
  })
}

interface RequestPerson { userId: string; name: string; username: string; photoUrl: string | null; roleLabel: string; city: string | null }

const PERSON_SQL = (u: string) => `json_build_object('userId', ${u}.id, 'name', ${u}.display_name, 'username', ${u}.username, 'photoUrl', ${u}.avatar_url,
  'role', CASE WHEN pr.offers_coaching AND pr.offers_hitting THEN 'both' WHEN pr.offers_coaching THEN 'coach' WHEN pr.offers_hitting THEN 'hitter' ELSE 'player' END,
  'city', CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, ${u}.city) ELSE ${u}.city END)`

type RawPerson = Omit<RequestPerson, 'roleLabel'> & { role: keyof typeof PLAYERS_COPY.roles }
const person = ({ role, ...p }: RawPerson): RequestPerson => ({ ...p, roleLabel: PLAYERS_COPY.roles[role] })

export async function listRequests(db: Db, actor: Actor): Promise<{ incoming: { requestId: string; person: RequestPerson; note: string | null; sentAt: Date }[]; outgoing: { requestId: string; person: RequestPerson; sentAt: Date }[]; past: PastInvitation[] }> {
  const hidden = `NOT EXISTS (SELECT 1 FROM connection_request_hides h WHERE h.request_id = r.id AND h.user_id = $1)`
  const inc = await db.query<{ requestId: string; person: RawPerson; note: string | null; sentAt: Date }>(
    `SELECT r.id AS "requestId", ${PERSON_SQL('u')} AS person, r.note, r.created_at AS "sentAt"
     FROM connection_requests r JOIN users u ON u.id = r.from_user_id LEFT JOIN providers pr ON pr.user_id = u.id
     WHERE r.to_user_id = $1 AND r.status = 'pending' AND ${LIVE('r.', 2)} AND ${hidden}
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1))
     ORDER BY r.created_at DESC, r.id DESC`, [actor.userId, liveCutoff()])
  const out = await db.query<{ requestId: string; person: RawPerson; sentAt: Date }>(
    `SELECT r.id AS "requestId", ${PERSON_SQL('u')} AS person, r.created_at AS "sentAt"
     FROM connection_requests r JOIN users u ON u.id = r.to_user_id LEFT JOIN providers pr ON pr.user_id = u.id
     WHERE r.from_user_id = $1 AND r.status IN ('pending', 'declined') AND ${LIVE('r.', 2)} AND ${hidden}
     ORDER BY r.created_at DESC, r.id DESC`, [actor.userId, liveCutoff()])
  const past = await listPastInvitations(db, actor)
  return { incoming: inc.map((r) => ({ ...r, person: person(r.person) })), outgoing: out.map((r) => ({ ...r, person: person(r.person) })), past }
}

export interface PastInvitation {
  requestId: string
  person: RequestPerson
  note: string | null
  status: 'accepted' | 'declined'
  direction: 'incoming' | 'outgoing'
  decidedAt: Date
}

async function listPastInvitations(db: Db, actor: Actor): Promise<PastInvitation[]> {
  const unhidden = `NOT EXISTS (SELECT 1 FROM connection_request_hides h WHERE h.request_id = r.id AND h.user_id = $1)`
  const rows = await db.query<{ requestId: string; person: RawPerson; note: string | null; status: 'accepted' | 'declined'; direction: 'incoming' | 'outgoing'; decidedAt: Date }>(
    `SELECT r.id AS "requestId", ${PERSON_SQL('u')} AS person, r.note, r.status, 'incoming' AS direction, r.decided_at AS "decidedAt"
     FROM connection_requests r JOIN users u ON u.id = r.from_user_id LEFT JOIN providers pr ON pr.user_id = u.id
     WHERE r.to_user_id = $1 AND r.status IN ('accepted', 'declined') AND ${unhidden}
     UNION ALL
     SELECT r.id AS "requestId", ${PERSON_SQL('u')} AS person, r.note, r.status, 'outgoing' AS direction, r.decided_at AS "decidedAt"
     FROM connection_requests r JOIN users u ON u.id = r.to_user_id LEFT JOIN providers pr ON pr.user_id = u.id
     WHERE r.from_user_id = $1 AND r.status = 'accepted' AND ${unhidden}
     ORDER BY "decidedAt" DESC, "requestId" DESC`, [actor.userId])
  return rows.map((r) => ({ ...r, person: person(r.person) }))
}

export async function hideInvitation(db: Db, actor: Actor, requestId: string): Promise<{ hidden: boolean }> {
  const party = await maybeOne(db,
    `SELECT 1 FROM connection_requests WHERE id = $1 AND (from_user_id = $2 OR to_user_id = $2)`, [requestId, actor.userId])
  if (!party) throw fail.notFound('Request')
  await db.query(`INSERT INTO connection_request_hides (request_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [requestId, actor.userId])
  return { hidden: true }
}
