import { z } from 'zod'
import { DEFAULT_TIME_ZONE, todayIn } from '@/lib/time'
import { maybeOne, tx, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { newId } from '../../ids'
import { gender, isoDate, personName } from '../../schemas'
import { UNSETTLED_NOTE, UNSETTLED_SQL } from '../bookings/status'
import type { Actor } from './accounts'
import { ERROR_REASONS } from '@/lib/format'
import { ageOn, forgetPlayersInBookings, getPlayer, levelInput, requireManagedPlayer, resolveLevel, type Player } from './players'

export const addJuniorInput = z.object({
  displayName: personName,
  birthDate: isoDate,
  gender,
  guardianConsent: z.literal(true, { error: ERROR_REASONS.guardian_consent_required }),
  level: levelInput,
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
  checkJuniorAge(input.birthDate, field && `${field}.birthDate`)
  let level: ReturnType<typeof resolveLevel>
  try {
    level = resolveLevel(null, input.level, { junior: true, required: true })
  } catch (error) {
    if (field && error instanceof AppError) throw fail.badRequest(error.message, { ...(error.details as object), field: `${field}.level` })
    throw error
  }
  const playerId = newId('ply')
  await t.query(
    `INSERT INTO players (id, guardian_user_id, display_name, birth_date, gender, utr_singles, utr_doubles, ntrp, wtn, utr_profile_id, tier)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [playerId, guardian.userId, input.displayName, input.birthDate, input.gender ?? null,
      level.utrSingles, level.utrDoubles, level.ntrp, level.wtn, level.utrProfileId, level.tier])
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
  const unsettled = await maybeOne(db,
    `SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.player_id = $1 AND ${UNSETTLED_SQL}`,
    [playerId])
  if (unsettled) throw fail.conflict(`Cancel this junior’s upcoming bookings first. ${UNSETTLED_NOTE}`)
  await tx(async (t) => {
    await forgetPlayersInBookings(t, [playerId])
    await t.query(`DELETE FROM players WHERE id = $1`, [playerId])
  })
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
