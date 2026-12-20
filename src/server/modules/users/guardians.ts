import { z } from 'zod'
import { DEFAULT_TIME_ZONE, todayIn } from '@/lib/time'
import { maybeOne, tx, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { newId } from '../../ids'
import { gender, isoDate, personName } from '../../schemas'
import type { Actor } from './accounts'
import { declineInvite } from '../bookings/engine'
import { expireCheckouts } from '../payments/core'
import { ERROR_REASONS, KID_COPY } from '@/lib/format'
import { tombstonePlayerGroups } from './first-join'
import { ageOn, getPlayer, levelInput, requireManagedPlayer, resolveLevel, SETTLING_SQL, UPCOMING_COUNT_SQL, type Player } from './players'

export const juniorInterests = z.enum(['lessons', 'groups', 'hiring a paid hitter', 'casual practice', 'camps', 'tournaments'])
export type JuniorInterest = z.output<typeof juniorInterests>
export const addJuniorInput = z.object({
  displayName: personName.optional(),
  name: personName.optional(),
  interests: z.array(juniorInterests).max(6).default([]),
  birthDate: isoDate.optional(),
  birthYear: z.number().int().min(new Date().getFullYear() - 18).optional(),
  gender,
  guardianConsent: z.literal(true, { error: ERROR_REASONS.guardian_consent_required }),
  level: levelInput.optional(),
})

export type NewJunior = z.output<typeof addJuniorInput>

export interface Consent {
  attestedAt: Date
  verifiedAt: Date | null
}

function checkJuniorAge(birthDate: string, field?: string): void {
  const age = ageOn(birthDate, todayIn(DEFAULT_TIME_ZONE))
  if (age < 0) throw fail.badRequest('Birth date is in the future.', { reason: 'birth_date_invalid', ...(field ? { field } : {}) })
  if (age >= 18) throw fail.badRequest('Players 18 and older should make their own account.', { reason: 'birth_date_adult', ...(field ? { field } : {}) })
}

export async function insertJunior(t: Db, guardian: { userId: string; displayName: string }, input: NewJunior, ip: string | null, field?: string): Promise<string> {
  const displayName = input.displayName ?? input.name
  if (!displayName) throw fail.badRequest('Give a name.', { reason: 'name_required', ...(field ? { field: `${field}.displayName` } : {}) })
  const hasDate = !!input.birthDate
  const hasYear = input.birthYear != null
  if (hasDate === hasYear) throw fail.badRequest('Give either a birth date or a birth year.', { reason: 'birth_required', ...(field ? { field: `${field}.birthDate` } : {}) })
  const birthDate = input.birthDate ?? `${input.birthYear}-12-31`
  checkJuniorAge(birthDate, field && `${field}.birthDate`)
  let level: ReturnType<typeof resolveLevel>
  try {
    level = resolveLevel(null, input.level ?? {}, { junior: true, required: false })
  } catch (error) {
    if (field && error instanceof AppError) throw fail.badRequest(error.message, { ...(error.details as object), field: `${field}.level` })
    throw error
  }
  const playerId = newId('ply')
  await t.query(
    `INSERT INTO players (id, guardian_user_id, display_name, birth_date, birth_year, gender, utr_singles, utr_doubles, ntrp, wtn, utr_profile_id, tier, interests)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [playerId, guardian.userId, displayName, input.birthDate ?? null, input.birthYear ?? null, input.gender ?? null,
      level.utrSingles, level.utrDoubles, level.ntrp, level.wtn, level.utrProfileId, level.tier, input.interests ?? []])
  await t.query(
    `INSERT INTO guardian_consents (id, player_id, guardian_user_id, signature_name, ip) VALUES ($1, $2, $3, $4, $5)`,
    [newId('csn'), playerId, guardian.userId, guardian.displayName, ip])
  return playerId
}

export async function addJunior(db: Db, actor: Actor, input: NewJunior, ip: string | null): Promise<Player> {
  if (!actor.adultConfirmed) throw fail.forbidden('Only adults can add juniors.')
  const playerId = await tx((t) => insertJunior(t, actor, input, ip))
  return (await getPlayer(db, playerId))!
}

export async function removeJunior(db: Db, actor: Actor, playerId: string): Promise<void> {
  const player = await requireManagedPlayer(db, actor, playerId)
  if (!player.guardianUserId) throw fail.badRequest('You can only remove juniors you manage.')
  const pages = await tx(async (t) => {
    await t.query(`SELECT 1 FROM players WHERE id = $1 FOR UPDATE`, [playerId])
    const { n, settling } = (await maybeOne<{ n: number; settling: boolean }>(t, `SELECT ${UPCOMING_COUNT_SQL('$1')} AS n, ${SETTLING_SQL('$1')} AS settling`, [playerId]))!
    const name = player.displayName.trim().split(/\s+/)[0]
    const title = KID_COPY.cantRemoveTitle.replace('{name}', name)
    if (n > 0) {
      throw fail.conflict((n === 1 ? KID_COPY.hasUpcomingOne : KID_COPY.hasUpcomingMany).replace('{name}', name).replace('{n}', String(n)),
        { reason: 'kid_has_upcoming', title, upcomingCount: n })
    }
    if (settling) throw fail.conflict(KID_COPY.settling, { reason: 'kid_payments_settling', title })
    const invites = await t.query<{ id: string }>(`SELECT id FROM bookings WHERE player_id = $1 AND status = 'invited' ORDER BY created_at`, [playerId])
    const collected: string[] = []
    for (const { id } of invites) collected.push(...(await declineInvite(t, id, true)).pages)
    await t.query(`UPDATE players SET removed_at = now(), avatar_url = NULL, updated_at = now() WHERE id = $1`, [playerId])
    await t.query(`DELETE FROM photos WHERE player_id = $1`, [playerId])
    await tombstonePlayerGroups(t, playerId)
    await t.query(`DELETE FROM student_group_members WHERE player_id = $1`, [playerId])
    return collected
  })
  await expireCheckouts(pages)
}

export async function getConsent(db: Db, playerId: string): Promise<Consent | null> {
  return maybeOne<Consent>(db,
    `SELECT attested_at AS "attestedAt", verified_at AS "verifiedAt" FROM guardian_consents
     WHERE player_id = $1 AND revoked_at IS NULL`, [playerId])
}

export async function markGuardianVerified(db: Db, guardianUserId: string, paymentId: string): Promise<void> {
  await db.query(
    `UPDATE guardian_consents SET verified_at = now(), verified_payment_id = $2
     WHERE guardian_user_id = $1 AND verified_at IS NULL AND revoked_at IS NULL`, [guardianUserId, paymentId])
}

export async function assertJuniorBookable(db: Db, player: Player): Promise<void> {
  if (!player.guardianUserId) return
  if (!(await getConsent(db, player.id))) throw fail.forbidden('Guardian consent is missing for this junior.')
}
