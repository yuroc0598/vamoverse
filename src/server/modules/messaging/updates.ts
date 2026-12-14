import { CHAT_UPDATE_COPY, CHAT_UPDATE_GROUP_FORBIDDEN, type ChatUpdateActor, type ChatUpdateKind } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { newId } from '../../ids'
import { syncMemberRows } from './messages'

export type UpdateAudience = 'coach' | 'others'
export type UpdateSubject = { type: 'booking' | 'session' | 'registration' | 'event_day' | 'order' | 'invite'; id: string }

export type UpdateTarget = { direct: { providerId: string; familyUserId: string } } | { conversationId: string }

export interface PostUpdateInput {
  kind: ChatUpdateKind
  eventKey: string
  actor: ChatUpdateActor
  target: UpdateTarget
  params: Record<string, string>
  subject: UpdateSubject
  recipients?: string[] | 'all'
}

export type UpdateSkip = 'no_thread' | 'blocked' | 'no_member'

export interface PostUpdateResult { posted: UpdateAudience[]; skipped: UpdateSkip | null }

const EVENT_KEY = /^([a-z_]+):([A-Za-z0-9_.-]{1,100}):([A-Za-z0-9_.-]{1,60})$/
const SUBJECT_ID = /^[A-Za-z0-9_.-]{1,100}$/
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/
export const UPDATE_VALUE_MAX = 160
export const UPDATE_BODY_MAX = 600

function fill(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? '')
}

export function renderUpdate(kind: ChatUpdateKind, actor: ChatUpdateActor, params: Record<string, string>): { title: string; coach: string | null; others: string | null } {
  const def = CHAT_UPDATE_COPY[kind]
  if (!def.actors.includes(actor)) throw new Error(`update ${kind} cannot be posted by ${actor}`)
  const tooLong = Object.entries(params).filter(([, value]) => typeof value !== 'string' || value.length > UPDATE_VALUE_MAX || CONTROL.test(value))
  if (tooLong.length) throw new Error(`update ${kind} has unusable values for ${tooLong.map(([key]) => key).join(', ')}`)
  const missing = def.required.filter((key) => !params[key]?.trim())
  if (missing.length) throw new Error(`update ${kind} needs ${missing.join(', ')}`)
  const allowed = new Set([...def.required, ...Object.keys(def.optional ?? {})])
  const extra = Object.keys(params).filter((key) => !allowed.has(key))
  if (extra.length) throw new Error(`update ${kind} does not take ${extra.join(', ')}`)
  if (def.scope === 'group') {
    const banned = CHAT_UPDATE_GROUP_FORBIDDEN.filter((key) => key in params)
    if (banned.length) throw new Error(`group update ${kind} cannot carry ${banned.join(', ')}`)
    if (Object.values(params).some((value) => value.includes('$'))) throw new Error(`group update ${kind} cannot carry money`)
  }
  const filled = { ...(def.optional ?? {}), ...params }
  // Build 72: the invite kind carries a cancelled variant for coach-withdrawn
  // invites ('{coach} cancelled the invite.'), same kind/title/audiences.
  const inviteCancel = kind === 'invite' && filled.state === 'cancelled'
    ? { text: '{coach} cancelled the invite.', self: 'You cancelled the invite.' }
    : null
  const line = (audience: UpdateAudience) => {
    const copy = def[audience]
    if (!copy) return null
    const base = inviteCancel ?? copy
    const mine = (audience === 'coach' && actor === 'coach') || (audience === 'others' && actor === 'family')
    return fill(mine && base.self ? base.self : base.text, filled)
  }
  const out = { title: params.headline?.trim() ? params.headline.trim() : def.title, coach: line('coach'), others: line('others') }
  if ([out.coach, out.others].some((text) => text !== null && (text.length < 1 || text.length > UPDATE_BODY_MAX))) throw new Error(`update ${kind} renders outside the allowed length`)
  return out
}

interface Thread { id: string; providerUserId: string; kind: 'direct' | 'offering' | 'event' | 'group' | 'pair' }

async function resolveThread(t: Db, target: UpdateTarget): Promise<{ thread: Thread | null; recipientUsers: Record<UpdateAudience, string | null>; blocked: boolean }> {
  if ('direct' in target) {
    const row = await maybeOne<{ id: string; providerUserId: string }>(t,
      `SELECT c.id, pr.user_id AS "providerUserId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id
       WHERE c.kind = 'direct' AND c.provider_id = $1 AND c.direct_user_id = $2`, [target.direct.providerId, target.direct.familyUserId])
    if (!row) return { thread: null, recipientUsers: { coach: null, others: null }, blocked: false }
    const blocked = Boolean(await maybeOne(t,
      `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2
       UNION ALL SELECT 1 FROM user_blocks WHERE (blocker_user_id = $3 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $3)`,
      [target.direct.providerId, target.direct.familyUserId, row.providerUserId]))
    return { thread: { id: row.id, providerUserId: row.providerUserId, kind: 'direct' }, recipientUsers: { coach: row.providerUserId, others: target.direct.familyUserId }, blocked }
  }
  const row = await maybeOne<{ id: string; providerUserId: string | null; kind: Thread['kind'] | 'pair' }>(t,
    `SELECT c.id, pr.user_id AS "providerUserId", c.kind FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [target.conversationId])
  return { thread: row ? { id: row.id, providerUserId: row.providerUserId ?? '', kind: row.kind } : null, recipientUsers: { coach: null, others: null }, blocked: false }
}

async function memberExists(t: Db, conversationId: string, audience: UpdateAudience, userId: string | null): Promise<boolean> {
  if (userId) {
    return Boolean(await maybeOne(t, `SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [conversationId, userId]))
  }
  return Boolean(await maybeOne(t,
    `SELECT 1 FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE cm.conversation_id = $1 AND cm.left_at IS NULL AND (cm.user_id = pr.user_id) = ($2 = 'coach')
       AND (cm.user_id = pr.user_id OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = cm.user_id)) LIMIT 1`, [conversationId, audience]))
}

async function reachable(t: Db, conversationId: string, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(t,
    `SELECT 1 FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cm.user_id <> pr.user_id
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = cm.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = cm.user_id) OR (ub.blocker_user_id = cm.user_id AND ub.blocked_user_id = pr.user_id))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks rb JOIN providers rp ON rp.id = rb.provider_id WHERE rp.user_id = cm.user_id AND rb.user_id = pr.user_id)`,
    [conversationId, userId]))
}

export async function postUpdate(t: Db, input: PostUpdateInput): Promise<PostUpdateResult> {
  const def = CHAT_UPDATE_COPY[input.kind]
  const key = EVENT_KEY.exec(input.eventKey)
  if (!key || key[1] !== input.kind || key[2] !== input.subject.id || !SUBJECT_ID.test(input.subject.id)) throw new Error(`update ${input.kind} needs an eventKey of the form ${input.kind}:<subject id>:<transition id>`)
  const wantsDirect = 'direct' in input.target
  if ((def.scope === 'direct') !== wantsDirect) throw new Error(`update ${input.kind} cannot target a ${wantsDirect ? 'direct' : 'group'} thread`)
  if (input.recipients !== undefined && def.scope !== 'group') throw new Error(`update ${input.kind} cannot take recipients`)
  if (input.recipients === undefined && def.scope === 'group') throw new Error(`update ${input.kind} needs an explicit recipient list`)
  const copy = renderUpdate(input.kind, input.actor, input.params)
  const { thread, recipientUsers, blocked } = await resolveThread(t, input.target)
  if (!thread) return { posted: [], skipped: 'no_thread' }
  if (def.scope === 'direct' ? thread.kind !== 'direct' : !['offering', 'event', 'group'].includes(thread.kind)) throw new Error(`update ${input.kind} cannot target a ${thread.kind} thread`)
  if (blocked) return { posted: [], skipped: 'blocked' }
  const posted: UpdateAudience[] = []
  const insert = async (audience: UpdateAudience, body: string, recipient: string | null): Promise<boolean> => (await t.query<{ id: string }>(
    `INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
     VALUES ($1, $2, $3, 'update', $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (conversation_id, event_key, audience, COALESCE(recipient_user_id, '')) WHERE kind = 'update' DO NOTHING RETURNING id`,
    [newId('msg'), thread.id, body, input.kind, audience, recipient, input.eventKey, copy.title, input.subject.type, input.subject.id])).length > 0
  for (const audience of ['coach', 'others'] as const) {
    const body = copy[audience]
    if (!body) continue
    if (audience === 'others' && Array.isArray(input.recipients)) {
      let any = false
      await syncMemberRows(t, thread.id, thread.kind)
      for (const userId of [...new Set(input.recipients)]) if (await reachable(t, thread.id, userId) && await insert('others', body, userId)) any = true
      if (any) posted.push('others')
      continue
    }
    if (!(await memberExists(t, thread.id, audience, recipientUsers[audience]))) continue
    if (await insert(audience, body, recipientUsers[audience])) posted.push(audience)
  }
  return { posted, skipped: posted.length ? null : 'no_member' }
}
