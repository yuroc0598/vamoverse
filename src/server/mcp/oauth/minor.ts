import { maybeOne, type Db } from '../../db'
import { todayIn } from '@/lib/time'
import { ageOn, effectiveBirthDate } from '../../modules/users/players'

export type ConsentBlock = { blocked: false } | { blocked: true; reason: 'setup_required' | 'minor_consent_required' }

export async function consentBlockFor(db: Db, userId: string): Promise<ConsentBlock> {
  const row = await maybeOne<{ adultConfirmed: boolean; onboarded: boolean; guardianUserId: string | null; birthDate: string | null; birthYear: number | null }>(
    db,
    `SELECT u.adult_confirmed_at IS NOT NULL AS "adultConfirmed",
            u.onboarded_at IS NOT NULL AS onboarded,
            p.guardian_user_id AS "guardianUserId",
            p.birth_date AS "birthDate",
            p.birth_year AS "birthYear"
       FROM users u LEFT JOIN players p ON p.user_id = u.id AND p.removed_at IS NULL
      WHERE u.id = $1`,
    [userId],
  )
  if (!row) return { blocked: true, reason: 'setup_required' }
  if (!row.onboarded) return { blocked: true, reason: 'setup_required' }
  if (!row.adultConfirmed) return { blocked: true, reason: 'minor_consent_required' }
  if (row.guardianUserId !== null) return { blocked: true, reason: 'minor_consent_required' }
  const born = effectiveBirthDate(row)
  if (born && ageOn(born, todayIn('America/Los_Angeles')) < 18) {
    return { blocked: true, reason: 'minor_consent_required' }
  }
  return { blocked: false }
}
