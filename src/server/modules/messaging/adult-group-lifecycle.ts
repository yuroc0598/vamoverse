import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'

export const ADULT_GROUP_STRIPE_CLASS = 1_196_310_861
export const ADULT_GROUP_STRIPES = 256
export const ADMISSION_LOCK_BUDGET_MS = 5000
export const DELETION_LOCK_BUDGET_MS = 15000

export const admissionBudgetMs = (): number => Number(process.env.ADULT_GROUP_ADMISSION_BUDGET_MS) || ADMISSION_LOCK_BUDGET_MS
export const deletionBudgetMs = (): number => Number(process.env.ADULT_GROUP_DELETION_BUDGET_MS) || DELETION_LOCK_BUDGET_MS

export type BusyReason = 'adult_groups_busy' | 'deletion_busy'

const BUSY_COPY = 'This is taking longer than usual. Nothing was changed. Please try again in a moment.'

export const busy = (reason: BusyReason) => fail.unavailable(BUSY_COPY, { reason })

export const isBusy = (error: unknown): boolean => error instanceof Error && 'details' in error && ['adult_groups_busy', 'deletion_busy'].includes((error as { details?: { reason?: string } }).details?.reason ?? '')

const sqlState = (error: unknown): string | null => (typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : null)

export const ROLLBACK_CODES = ['40P01', '40001']

export const isRolledBack = (error: unknown): boolean => ROLLBACK_CODES.includes(sqlState(error) ?? '')

export async function stripesOf(t: Db, userIds: string[]): Promise<number[]> {
  const rows = await t.query<{ s: number }>(
    `SELECT DISTINCT ((hashtext(u) % ${ADULT_GROUP_STRIPES}) + ${ADULT_GROUP_STRIPES}) % ${ADULT_GROUP_STRIPES} AS s FROM unnest($1::text[]) AS u ORDER BY s`, [[...new Set(userIds)]])
  return rows.map((r) => Number(r.s))
}

export interface AcquireOptions { budgetMs: number; reason: BusyReason; now?: () => number }

export async function acquireStripes(t: Db, userIds: string[], mode: 'shared' | 'exclusive', options: AcquireOptions): Promise<number[]> {
  const now = options.now ?? (() => performance.now())
  const stripes = await stripesOf(t, userIds)
  const previous = (await maybeOne<{ v: string }>(t, `SELECT current_setting('lock_timeout') AS v`))!.v
  const deadline = now() + options.budgetMs
  const lock = mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock'
  for (const stripe of stripes) {
    const remaining = deadline - now()
    if (remaining < 1) throw busy(options.reason)
    const ms = Math.min(Math.ceil(remaining), options.budgetMs)
    try {
      await t.query(`SELECT set_config('lock_timeout', $1, true)`, [`${ms}ms`])
      await t.query(`SELECT ${lock}($1::int, $2::int)`, [ADULT_GROUP_STRIPE_CLASS, stripe])
    } catch (error) {
      if (sqlState(error) === '55P03') throw busy(options.reason)
      throw error
    }
  }
  await t.query(`SELECT set_config('lock_timeout', $1, true)`, [previous])
  return stripes
}

const eligibleSuccessor = `SELECT m.user_id AS "userId" FROM conversation_members m JOIN users u ON u.id = m.user_id
  WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2
    AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
  ORDER BY m.member_since ASC, m.user_id ASC LIMIT 1 FOR UPDATE OF m`

export async function succeedOrArchive(t: Db, conversationId: string, leavingUserId: string): Promise<{ archived: boolean; owner: string | null }> {
  const next = await maybeOne<{ userId: string }>(t, eligibleSuccessor, [conversationId, leavingUserId])
  if (next) {
    await t.query(`UPDATE conversations SET owner_user_id = $2 WHERE id = $1`, [conversationId, next.userId])
    return { archived: false, owner: next.userId }
  }
  await t.query(`UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'archived'), left_by_sync = false WHERE conversation_id = $1 AND left_at IS NULL AND user_id <> $2`, [conversationId, leavingUserId])
  await t.query(`UPDATE conversations SET archived_at = now(), owner_user_id = NULL WHERE id = $1`, [conversationId])
  return { archived: true, owner: null }
}

export async function lockedAdultGroups(t: Db, userId: string): Promise<string[]> {
  const rows = await t.query<{ id: string }>(
    `SELECT c.id FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_id = $1 AND m.left_at IS NULL AND c.kind = 'adult_group' ORDER BY c.id FOR UPDATE OF c`, [userId])
  return rows.map((r) => r.id)
}

export async function settleDeletedMember(t: Db, userId: string, conversationIds: string[]): Promise<void> {
  for (const id of conversationIds) {
    const owner = await maybeOne<{ owner: string | null; archived: boolean }>(t,
      `SELECT owner_user_id AS owner, archived_at IS NOT NULL AS archived FROM conversations WHERE id = $1`, [id])
    if (owner && !owner.archived && owner.owner === userId) await succeedOrArchive(t, id, userId)
    await t.query(`UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'left'), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [id, userId])
  }
}
