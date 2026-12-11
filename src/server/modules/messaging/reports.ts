import { tx, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import { runEffects } from '../payments/settlement'
import { fail } from '../../errors'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { block, blockUser } from '../clients/blocks'
import { MESSAGE_COPY } from '@/lib/format'
import { userBlockTarget, requireCoachThread, loadConvo, groupReportAccess, memberCurrentSql, HOST_SQL, type Convo, type GroupReportAccess, type ThreadKind } from './messages'

export async function reportThread(db: Db, actor: Actor, threadId: string, reason: string | null): Promise<void> {
  const other = await userBlockTarget(db, actor, threadId)
  if (other) {
    await tx(async (t) => {
      await t.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5)`,
        [newId('rpt'), threadId, actor.userId, other, reason || null])
      await blockUser(t, actor.userId, other)
    })
    return
  }
  const convo = await requireCoachThread(db, actor, threadId)
  if (!convo.directUserId) throw fail.badRequest(MESSAGE_COPY.oneToOneOnly)
  const reported = convo.directUserId
  await runEffects(db, await tx(async (t) => {
    await t.query(
      `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('rpt'), convo.providerId, convo.id, actor.userId, reported, reason || null])
    return block(t, convo.providerId, reported)
  }))
}

export const GROUP_REPORT_REASONS = ['spam', 'harassment', 'other'] as const
export type GroupReportReason = (typeof GROUP_REPORT_REASONS)[number]

const groupReportEligibleFrom = (kind: ThreadKind, now: string) => `FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id
  WHERE c.id = $1 AND c.archived_at IS NULL AND c.kind NOT IN ('direct', 'pair') AND ${memberCurrentSql(kind, now)}
    AND NOT ${HOST_SQL('$2')} AND c.owner_user_id IS DISTINCT FROM $2`

const groupReportInsert = (kind: ThreadKind) => `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, target_type, reason)
  SELECT $3::text, c.provider_id, c.id, $2::text, NULL, 'group_conversation', $4::text
  ${groupReportEligibleFrom(kind, '$5')}
  ON CONFLICT (conversation_id, reporter_user_id) WHERE target_type = 'group_conversation' AND conversation_id IS NOT NULL DO NOTHING
  RETURNING id`

const groupReportStandingSql = (kind: ThreadKind) => `SELECT EXISTS (SELECT 1 FROM message_reports r WHERE r.conversation_id = c.id AND r.reporter_user_id = $2 AND r.target_type = 'group_conversation') AS duplicate
  ${groupReportEligibleFrom(kind, '$3')}`

export type GroupReportStanding = 'duplicate' | 'eligible' | 'ineligible'

export async function groupReportStanding(db: Db, actor: Actor, convo: Convo | null): Promise<GroupReportStanding> {
  if (!convo || convo.archivedAt) return 'ineligible'
  const standingSql = groupReportStandingSql(convo.kind)
  const rows = await db.query<{ duplicate: boolean }>(standingSql,
    standingSql.includes('$3') ? [convo.id, actor.userId, businessNow()] : [convo.id, actor.userId])
  if (!rows.length) return 'ineligible'
  return rows[0].duplicate ? 'duplicate' : 'eligible'
}

function refuseGroupReport(access: Exclude<GroupReportAccess, 'ok'>): never {
  if (access === 'not_group') throw fail.badRequest(MESSAGE_COPY.reportGroupNotGroup, { reason: 'not_group' })
  if (access === 'group_admin') throw fail.forbidden(MESSAGE_COPY.reportGroupAdmin, { reason: 'group_admin' })
  throw fail.notFound('Conversation')
}

export async function reportGroupConversation(db: Db, actor: Actor, threadId: string, reason: GroupReportReason): Promise<{ reported: true; alreadyReported: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const convo = await loadConvo(db, threadId)
    if (!convo) refuseGroupReport('not_found')
    const insertSql = groupReportInsert(convo.kind)
    const inserted = await db.query<{ id: string }>(insertSql,
      insertSql.includes('$5') ? [threadId, actor.userId, newId('rpt'), reason, businessNow()] : [threadId, actor.userId, newId('rpt'), reason])
    if (inserted.length) return { reported: true, alreadyReported: false }
    const standing = await groupReportStanding(db, actor, convo)
    if (standing === 'duplicate') return { reported: true, alreadyReported: true }
    if (standing === 'ineligible') {
      const access = await groupReportAccess(db, actor, convo)
      if (access !== 'ok') refuseGroupReport(access)
    }
  }
  throw new Error('group report did not settle')
}
