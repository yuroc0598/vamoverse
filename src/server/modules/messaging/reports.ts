import { type Db, tx } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { MESSAGE_COPY } from '@/lib/format'
import { userBlockTarget, requireCoachThread, loadConvo, groupReportAccess, memberCurrentSql, HOST_SQL, type Convo, type GroupReportAccess, type ThreadKind } from './messages'
import { blockUser, lockBlockPair } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'

export const REPORT_REASONS = ['spam', 'harassment', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

export interface ThreadReportResult { reported: true; alreadyReported: boolean; blocked: boolean }

export async function reportThread(
  db: Db, actor: Actor, threadId: string, reason: string | null, evidenceMessageIds?: string[],
): Promise<ThreadReportResult> {
  const other = await userBlockTarget(db, actor, threadId)
  if (other) {
    if (!reportV3Enabled()) {
      await db.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5)`,
        [newId('rpt'), threadId, actor.userId, other, reason || null])
      return { reported: true, alreadyReported: false, blocked: false }
    }
    return reportV3(db, actor, threadId, null, other, reason, evidenceMessageIds)
  }
  const convo = await requireCoachThread(db, actor, threadId)
  if (!convo.directUserId) throw fail.badRequest(MESSAGE_COPY.oneToOneOnly)
  const reported = convo.directUserId
  if (!reportV3Enabled()) {
    await db.query(
      `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('rpt'), convo.providerId, convo.id, actor.userId, reported, reason || null])
    return { reported: true, alreadyReported: false, blocked: false }
  }
  return reportV3(db, actor, threadId, convo.providerId, reported, reason, evidenceMessageIds)
}

// Report v3: reason + 1..20 evidence messages from the thread (at least one
// sent by the reported user), a 'pending' report row + evidence rows, and a
// PAIRWISE user_blocks row (reporter -> reported; every enforcement check is
// bidirectional, so one row blocks both directions). Unblock removes only the
// block row — the report row stays.
async function reportV3(
  db: Db, actor: Actor, threadId: string, providerId: string | null, reported: string, reason: string | null, evidenceMessageIds?: string[],
): Promise<ThreadReportResult> {
  const ids = [...new Set((evidenceMessageIds ?? []).map((s) => s.trim()).filter(Boolean))]
  if (!ids.length) {
    // Legacy 6.5 shape (reason only, no evidence): accept with 200, flag the
    // row for review, and apply the same pairwise block. 6.5 reasons are free
    // text, so no enum check here — the value is stored as-is.
    return tx(async (t) => {
      await lockBlockPair(t, actor.userId, reported)
      const [existing] = await t.query<{ id: string }>(
        `SELECT id FROM message_reports WHERE conversation_id = $1 AND reporter_user_id = $2 AND reported_user_id = $3 AND target_type = 'user'`,
        [threadId, actor.userId, reported])
      const reportId = existing?.id ?? newId('rpt')
      if (!existing) {
        await t.query(
          `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason, status, client_shape) VALUES ($1, $2, $3, $4, $5, $6, 'pending', 'legacy')`,
          [reportId, providerId, threadId, actor.userId, reported, reason || null])
      }
      await blockUser(t, actor.userId, reported)
      return { reported: true as const, alreadyReported: Boolean(existing), blocked: true }
    })
  }
  if (!reason || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    throw fail.badRequest('Pick a reason for the report.', { reason: 'reason_required' })
  }
  if (ids.length > 20) throw fail.badRequest('Pick at most 20 messages as evidence.', { reason: 'evidence_too_many' })
  const rows = await db.query<{ id: string; sender: string | null }>(
    `SELECT id, sender_user_id AS sender FROM messages WHERE conversation_id = $1 AND id = ANY($2::text[])`, [threadId, ids])
  if (rows.length !== ids.length) throw fail.badRequest('Evidence must come from this conversation.', { reason: 'evidence_foreign' })
  if (!rows.some((r) => r.sender === reported)) {
    throw fail.badRequest('Evidence must include a message from the reported person.', { reason: 'evidence_reported_missing' })
  }
  return tx(async (t) => {
    await lockBlockPair(t, actor.userId, reported)
    const [existing] = await t.query<{ id: string }>(
      `SELECT id FROM message_reports WHERE conversation_id = $1 AND reporter_user_id = $2 AND reported_user_id = $3 AND target_type = 'user'`,
      [threadId, actor.userId, reported])
    const reportId = existing?.id ?? newId('rpt')
    if (!existing) {
      await t.query(
        `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason, status) VALUES ($1, $2, $3, $4, $5, $6, 'pending')`,
        [reportId, providerId, threadId, actor.userId, reported, reason])
    }
    for (const id of ids) {
      await t.query(`INSERT INTO message_report_evidence (report_id, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [reportId, id])
    }
    await blockUser(t, actor.userId, reported)
    return { reported: true as const, alreadyReported: Boolean(existing), blocked: true }
  })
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
