import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { maybeOne, tx, type Db } from '../db'
import { fail } from '../errors'
import { newId } from '../ids'

export const INVALID_SIGN_OUT_PROOF = 'invalid_sign_out_proof'
const PROOF_SECONDS = 30 * 24 * 60 * 60
const KEPT_PER_SESSION = 3
const SHAPE = /^(sop_[0-9a-f]{32})-([0-9a-f]{64})$/

export interface SignOutProof { proof: string; expiresAt: string }

const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex')

function sameHash(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

const invalid = () => fail.badRequest('This sign-out link can’t be used.', { reason: INVALID_SIGN_OUT_PROOF })

export async function mintSignOutProof(db: Db, input: { sessionId: string | null | undefined; userId: string; authKind: 'web' | 'app' | null | undefined; deviceToken: string | null }): Promise<SignOutProof | null> {
  if (input.authKind !== 'app' || !input.sessionId) return null
  const sessionId = input.sessionId
  return tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`sign-out-proof:${sessionId}`])
    const session = await maybeOne<{ refreshExpiresAt: Date }>(t,
      `SELECT refresh_expires_at AS "refreshExpiresAt" FROM auth_sessions WHERE id = $1 AND user_id = $2 AND kind = 'app' AND revoked_at IS NULL AND refresh_expires_at > now()`,
      [sessionId, input.userId])
    if (!session) return null
    const registration = input.deviceToken
      ? (await maybeOne<{ registration: string | null }>(t, `SELECT registration FROM devices WHERE token = $1 AND user_id = $2`, [input.deviceToken, input.userId]))?.registration ?? null
      : null
    const expiresAt = new Date(Math.min(Date.now() + PROOF_SECONDS * 1000, new Date(session.refreshExpiresAt).getTime()))
    const id = newId('sop')
    const secret = randomBytes(32).toString('hex')
    await t.query(
      `INSERT INTO sign_out_proofs (id, session_id, user_id, secret_hash, device_registration, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, sessionId, input.userId, hashOf(secret), registration, expiresAt])
    await t.query(
      `DELETE FROM sign_out_proofs WHERE session_id = $1 AND id NOT IN (SELECT id FROM sign_out_proofs WHERE session_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2)`,
      [sessionId, KEPT_PER_SESSION])
    return { proof: `${id}-${secret}`, expiresAt: expiresAt.toISOString() }
  })
}

export async function redeemSignOutProof(db: Db, proof: string): Promise<void> {
  const parts = SHAPE.exec(proof)
  if (!parts) throw invalid()
  const outcome = await tx(async (t) => {
    const row = await maybeOne<{ secretHash: string; sessionId: string; userId: string; registration: string | null; expired: boolean; used: boolean }>(t,
      `SELECT secret_hash AS "secretHash", session_id AS "sessionId", user_id AS "userId", device_registration AS registration,
         expires_at <= now() AS expired, used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1 FOR UPDATE`, [parts[1]])
    if (!row || !sameHash(hashOf(parts[2]), row.secretHash)) return 'invalid' as const
    if (row.used) return 'done' as const
    if (row.expired) return 'invalid' as const
    await t.query(`SELECT 1 FROM auth_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`, [row.sessionId, row.userId])
    await t.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, [row.sessionId, row.userId])
    if (row.registration) await t.query(`DELETE FROM devices WHERE registration = $1 AND user_id = $2`, [row.registration, row.userId])
    await t.query(`UPDATE sign_out_proofs SET used_at = now() WHERE id = $1`, [parts[1]])
    return 'done' as const
  })
  if (outcome === 'invalid') throw invalid()
}

export async function pruneSignOutProofs(db: Db): Promise<number> {
  const gone = await db.query(`DELETE FROM sign_out_proofs WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '1 day' RETURNING id`)
  return gone.length
}
