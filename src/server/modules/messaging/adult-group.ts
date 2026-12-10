import { createHash } from 'crypto'
import { db, maybeOne, tx, type Db } from '../../db'
import { adultGroupsEnabled } from '../../config'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { ERROR_REASONS } from '@/lib/format'
import { chatBoundaryMatches } from '../../auth/chat-boundary'
import { lockBlockPair } from '../clients/blocks'
import { ratingText } from '../clients/people'
import { PICKER_GUARDIAN_SQL, PICKER_PROVIDER_SQL, PICKER_ROLE_SQL, PICKER_SELF_LEVEL_COLS, PICKER_SELF_LEVEL_SQL, pickerRatingNumbers, type PickerRoleLabel } from '../clients/picker-display'
import type { Tier } from '@/lib/format'
import { PHOTO_USER_OK } from '../users/photo-policy'
import type { Actor } from '../users/accounts'
import { acquireStripes, admissionBudgetMs, busy, isRolledBack, succeedOrArchive } from './adult-group-lifecycle'
import { memberRef } from './adult-group-ref'
import { settleAliases, type ChatMode } from './messages'

export const ADULT_GROUP_MAX = 100
export const ADD_REQUESTS_PER_HOUR = 10
export const ADD_IDS_PER_HOUR = 100

const unavailable = () => fail.forbidden('Groups of people you know are not available yet.', { reason: 'adult_groups_unavailable' })
const missing = () => fail.notFound('Group')
const notEligible = () => fail.notFound('Someone you chose')

async function mutate<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isRolledBack(error)) throw busy('adult_groups_busy')
    throw error
  }
}

async function admission<T>(actor: Actor, userIds: string[], fn: (t: Db) => Promise<T>): Promise<T> {
  return mutate(() => tx(async (t) => {
    await acquireStripes(t, [actor.userId, ...userIds], 'shared', { budgetMs: admissionBudgetMs(), reason: 'adult_groups_busy' })
    return fn(t)
  }))
}

interface Locked { id: string; ownerUserId: string; title: string; mode: ChatMode }

async function lockGroup(t: Db, actor: Actor, conversationId: string, ownerOnly: boolean): Promise<Locked> {
  const row = await maybeOne<{ id: string; ownerUserId: string | null; archivedAt: Date | null; title: string; mode: ChatMode }>(t,
    `SELECT c.id, c.owner_user_id AS "ownerUserId", c.archived_at AS "archivedAt", c.title, c.mode FROM conversations c WHERE c.id = $1 AND c.kind = 'adult_group' FOR UPDATE`, [conversationId])
  if (!row || row.archivedAt || !row.ownerUserId) throw missing()
  const active = await maybeOne(t,
    `SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL`, [conversationId, actor.userId])
  if (!active) throw missing()
  if (ownerOnly && row.ownerUserId !== actor.userId) throw fail.forbidden('Only the group admin can do that.', { reason: 'not_group_admin' })
  return { id: row.id, ownerUserId: row.ownerUserId, title: row.title, mode: row.mode }
}

async function eligibleAdults(t: Db, creator: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await t.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.id = ANY($2::text[]) AND u.id <> $1 AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM connections c WHERE (c.user_a = $1 AND c.user_b = u.id) OR (c.user_a = u.id AND c.user_b = $1))
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN providers sp ON sp.id = vb.provider_id
         WHERE (sp.user_id = u.id AND vb.user_id = $1) OR (sp.user_id = $1 AND vb.user_id = u.id))`, [creator, ids])
  return new Set(rows.map((r) => r.id))
}

async function lockPairs(t: Db, actorId: string, ids: string[]): Promise<void> {
  for (const id of [...ids].sort()) await lockBlockPair(t, actorId, id)
}

async function requireAdult(t: Db, userId: string): Promise<void> {
  const row = await maybeOne<{ ok: boolean }>(t,
    `SELECT (adult_confirmed_at IS NOT NULL AND onboarded_at IS NOT NULL AND deleted_at IS NULL) AS ok FROM users WHERE id = $1`, [userId])
  if (!row?.ok) throw fail.forbidden(ERROR_REASONS.setup_required, { reason: 'setup_required' })
}

const SHOW_NAME_SQL = `COALESCE(u.show_name_in_new_groups AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL, false)`

async function seat(t: Db, conversationId: string, ids: string[]): Promise<void> {
  await t.query(
    `INSERT INTO chat_first_join (user_id, kind, source_id, show_name) SELECT u.id, 'adult_group', $1, ${SHOW_NAME_SQL} FROM users u WHERE u.id = ANY($2::text[]) ON CONFLICT DO NOTHING`, [conversationId, ids])
  await t.query(
    `INSERT INTO conversation_members (conversation_id, user_id, show_name, member_since)
     SELECT $1, u.id, ${SHOW_NAME_SQL}, now() FROM users u WHERE u.id = ANY($2::text[])
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL, left_reason = NULL, left_by_sync = false, member_since = now()
       WHERE conversation_members.left_at IS NOT NULL AND conversation_members.left_reason = 'removed'`, [conversationId, ids])
}

export interface GroupPerson { userId: string; name: string; username: string; photoUrl: string | null; area: string | null; ntrp: number | null; utr: number | null; roleLabel: PickerRoleLabel | null; isStudent: boolean }

export async function newGroupPeople(dbh: Db, actor: Actor): Promise<{ people: GroupPerson[] }> {
  if (!adultGroupsEnabled()) throw unavailable()
  const people = await dbh.query<GroupPerson & { isProvider: boolean; selfUtrSingles: number | null; selfUtrDoubles: number | null; selfNtrp: number | null; selfWtn: number | null; selfUtrProfileId: string | null; selfTier: Tier | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, u.username, CASE WHEN ${PHOTO_USER_OK('$1')} THEN u.avatar_url END AS "photoUrl",
       u.city AS area, ${PICKER_SELF_LEVEL_COLS()}, ${PICKER_PROVIDER_SQL('u.id')} AS "isProvider",
       ${PICKER_ROLE_SQL(PICKER_PROVIDER_SQL('u.id'), 'false', PICKER_GUARDIAN_SQL('u.id'), 'NULL', 'NULL')}
     FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     ${PICKER_SELF_LEVEL_SQL('u.id')}
     WHERE (c.user_a = $1 OR c.user_b = $1) AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN providers sp ON sp.id = vb.provider_id
         WHERE (sp.user_id = u.id AND vb.user_id = $1) OR (sp.user_id = $1 AND vb.user_id = u.id))
     ORDER BY u.display_name, u.id LIMIT 500`, [actor.userId])
  return { people: people.map((r) => ({ userId: r.userId, name: r.name, username: r.username, photoUrl: r.photoUrl, area: r.area,
    ...pickerRatingNumbers({ ntrp: r.selfNtrp, utrSingles: r.selfUtrSingles }), roleLabel: r.roleLabel as PickerRoleLabel | null, isStudent: !r.isProvider })) }
}

const hashOf = (name: string, ids: string[]) => createHash('sha256').update(JSON.stringify({ name, ids: [...ids].sort() })).digest('hex')

export async function newGroup(actor: Actor, input: { requestId: string; name: string; userIds: string[] }): Promise<{ threadId: string; created: boolean }> {
  if (!adultGroupsEnabled()) throw unavailable()
  const ids = [...new Set(input.userIds)]
  const hash = hashOf(input.name, ids)
  const out = await admission(actor, ids, async (t) => {
    await requireAdult(t, actor.userId)
    const claimed = await t.query(
      `INSERT INTO chat_group_requests (creator_user_id, request_id, payload_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING request_id`, [actor.userId, input.requestId, hash])
    if (!claimed.length) {
      const prior = (await maybeOne<{ hash: string; conversationId: string | null }>(t,
        `SELECT payload_hash AS hash, conversation_id AS "conversationId" FROM chat_group_requests WHERE creator_user_id = $1 AND request_id = $2`, [actor.userId, input.requestId]))!
      if (prior.hash !== hash) throw fail.conflict('That request was already used for something else.', { reason: 'request_reused' })
      const open = prior.conversationId ? await maybeOne(t,
        `SELECT 1 FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id AND c.archived_at IS NULL
         WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL`, [prior.conversationId, actor.userId]) : null
      if (!open) throw fail.conflict('That group is no longer available.', { reason: 'request_closed' })
      return { threadId: prior.conversationId!, created: false }
    }
    await lockPairs(t, actor.userId, ids)
    if ((await eligibleAdults(t, actor.userId, ids)).size !== ids.length) throw notEligible()
    if (ids.length + 1 > ADULT_GROUP_MAX) throw fail.badRequest('A group can have up to 100 people.', { reason: 'group_full' })
    const id = newId('cnv')
    await t.query(`INSERT INTO conversations (id, kind, title, mode, creator_user_id, owner_user_id) VALUES ($1, 'adult_group', $2, 'chat', $3, $3)`, [id, input.name, actor.userId])
    await seat(t, id, [actor.userId, ...ids])
    await t.query(`UPDATE chat_group_requests SET conversation_id = $3 WHERE creator_user_id = $1 AND request_id = $2`, [actor.userId, input.requestId, id])
    return { threadId: id, created: true }
  })
  if (out.created) await settleAliases(out.threadId)
  return out
}

async function charge(key: string, amount: number, limit: number): Promise<void> {
  const rows = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= now() - interval '1 hour' THEN $2 ELSE rate_limits.count + $2 END,
       window_start = CASE WHEN rate_limits.window_start <= now() - interval '1 hour' THEN now() ELSE rate_limits.window_start END
     RETURNING count`, [key, amount])
  if (rows[0].count > limit) throw fail.rateLimited()
}

async function chargeAdds(actorId: string, conversationId: string, requested: number): Promise<void> {
  const base = `add-group-members:${conversationId}:${actorId}`
  const requests = charge(`${base}:requests`, 1, ADD_REQUESTS_PER_HOUR).then(() => null, (e: unknown) => e)
  const ids = charge(`${base}:ids`, requested, ADD_IDS_PER_HOUR).then(() => null, (e: unknown) => e)
  const [a, b] = await Promise.all([requests, ids])
  if (a || b) throw a ?? b
}

async function activeCount(t: Db, conversationId: string): Promise<number> {
  return (await maybeOne<{ n: number }>(t,
    `SELECT count(*)::int AS n FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.left_at IS NULL`, [conversationId]))!.n
}

export async function addGroupMembers(actor: Actor, input: { threadId: string; userIds: string[] }): Promise<{ memberCount: number }> {
  if (!adultGroupsEnabled()) throw unavailable()
  const ids = [...new Set(input.userIds)]
  await chargeAdds(actor.userId, input.threadId, ids.length)
  return admission(actor, ids, async (t) => {
    const group = await lockGroup(t, actor, input.threadId, true)
    if (ids.includes(actor.userId)) throw notEligible()
    const rows = await t.query<{ userId: string; leftAt: Date | null; reason: string | null }>(
      `SELECT user_id AS "userId", left_at AS "leftAt", left_reason AS reason FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2::text[])`, [group.id, ids])
    const state = new Map(rows.map((r) => [r.userId, r]))
    const admit = ids.filter((id) => state.get(id)?.leftAt !== null || !state.has(id))
    if (admit.some((id) => state.get(id)?.reason === 'left')) throw notEligible()
    await lockPairs(t, actor.userId, admit)
    if ((await eligibleAdults(t, actor.userId, admit)).size !== admit.length) throw notEligible()
    if ((await activeCount(t, group.id)) + admit.length > ADULT_GROUP_MAX) throw fail.badRequest('A group can have up to 100 people.', { reason: 'group_full' })
    if (admit.length) await seat(t, group.id, admit)
    const memberCount = await activeCount(t, group.id)
    return { memberCount }
  }).then(async (out) => {
    await settleAliases(input.threadId)
    return out
  })
}

export async function removeGroupMember(actor: Actor, input: { threadId: string; memberRef: string }): Promise<{ removed: true }> {
  return mutate(() => tx(async (t) => {
    const group = await lockGroup(t, actor, input.threadId, true)
    const active = await t.query<{ userId: string }>(
      `SELECT m.user_id AS "userId" FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2`, [group.id, actor.userId])
    const target = active.find((m) => memberRef(group.id, actor.userId, m.userId) === input.memberRef)
    if (!target) throw fail.notFound('Member')
    await t.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 FOR UPDATE`, [group.id, target.userId])
    await t.query(`UPDATE conversation_members SET left_at = now(), left_reason = 'removed', left_by_sync = false WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [group.id, target.userId])
    return { removed: true as const }
  }))
}

export async function renameGroup(actor: Actor, input: { threadId: string; name: string }): Promise<{ title: string }> {
  return mutate(() => tx(async (t) => {
    const group = await lockGroup(t, actor, input.threadId, true)
    await t.query(`UPDATE conversations SET title = $2 WHERE id = $1`, [group.id, input.name])
    return { title: input.name }
  }))
}

async function isAdultGroup(conversationId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM conversations WHERE id = $1 AND kind = 'adult_group'`, [conversationId]))
}

export async function setGroupMode(actor: Actor, conversationId: string, mode: ChatMode): Promise<boolean> {
  if (!(await isAdultGroup(conversationId))) return false
  await mutate(() => tx(async (t) => {
    const group = await lockGroup(t, actor, conversationId, true)
    await t.query(`UPDATE conversations SET mode = $2 WHERE id = $1`, [group.id, mode])
  }))
  return true
}

export interface WebBinding { authKind?: 'web' | 'app' | null; authSessionKey?: string | null; chatBoundary?: unknown }

export async function leaveAdultGroup(actor: Actor, conversationId: string, web?: WebBinding): Promise<boolean> {
  if (!(await isAdultGroup(conversationId))) return false
  if (web?.authKind === 'web' && (!web.authSessionKey || !chatBoundaryMatches(web.authSessionKey, web.chatBoundary))) {
    throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
  }
  await mutate(() => tx(async (t) => {
    const group = await lockGroup(t, actor, conversationId, false)
    if (group.ownerUserId === actor.userId) await succeedOrArchive(t, group.id, actor.userId)
    await t.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 FOR UPDATE`, [group.id, actor.userId])
    await t.query(`UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'left'), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`, [group.id, actor.userId])
  }))
  return true
}
