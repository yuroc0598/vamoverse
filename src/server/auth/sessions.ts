import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { maybeOne, tx, type Db } from '../db'
import { newId } from '../ids'
import { pruneSignOutProofs } from './sign-out-proofs'

export interface AuthSession { token: string; refreshToken: string; expiresAt: string }
export type SessionKind = 'app' | 'web'

const ACCESS_SECONDS = 60 * 60
const REFRESH_SECONDS = 90 * 24 * 60 * 60
export const WEB_SECONDS = 30 * 24 * 60 * 60
const MAX_AGE = `created_at + interval '90 days'`
const REUSE_GRACE_SECONDS = 10
const TOUCH_SECONDS = 60 * 60

const newSecret = () => randomBytes(32).toString('base64url')
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
const secondsFromNow = (seconds: number) => new Date(Date.now() + seconds * 1000)

function sameHash(a: string, b: string | null): boolean {
  if (!b || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function splitRefresh(refreshToken: string): { id: string; secret: string } | null {
  const dot = refreshToken.indexOf('.')
  return dot > 0 ? { id: refreshToken.slice(0, dot), secret: refreshToken.slice(dot + 1) } : null
}

export async function createSession(db: Db, userId: string, kind: SessionKind, opts: { ttlSeconds?: number; userAgent?: string | null; passwordResetUntil?: Date; primaryProof?: true } = {}): Promise<AuthSession> {
  const id = newId('aus')
  const token = newSecret()
  const userAgent = opts.userAgent?.slice(0, 300) ?? null
  const proofAt = opts.primaryProof ? new Date() : null
  if (kind === 'web') {
    const expiresAt = secondsFromNow(opts.ttlSeconds ?? WEB_SECONDS)
    await db.query(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at, user_agent, password_reset_until, primary_proof_at) VALUES ($1, $2, 'web', $3, $4, $5, $6, $7)`,
      [id, userId, tokenHash(token), expiresAt, userAgent, opts.passwordResetUntil ?? null, proofAt])
    return { token, refreshToken: '', expiresAt: expiresAt.toISOString() }
  }
  const refreshSecret = newSecret()
  const expiresAt = secondsFromNow(opts.ttlSeconds ?? ACCESS_SECONDS)
  await db.query(
    `INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at, refresh_hash, refresh_expires_at, user_agent, password_reset_until, primary_proof_at)
     VALUES ($1, $2, 'app', $3, $4, $5, $6, $7, $8, $9)`,
    [id, userId, tokenHash(token), expiresAt, tokenHash(refreshSecret), secondsFromNow(REFRESH_SECONDS), userAgent, opts.passwordResetUntil ?? null, proofAt])
  return { token, refreshToken: `${id}.${refreshSecret}`, expiresAt: expiresAt.toISOString() }
}

export async function sessionForToken(db: Db, token: string): Promise<{ id: string; userId: string; kind: SessionKind; resettingPassword: boolean } | null> {
  const row = await maybeOne<{ id: string; userId: string; kind: SessionKind; stale: boolean; resetting: boolean | null }>(db,
    `SELECT id, user_id AS "userId", kind, last_used_at < now() - $2 * interval '1 second' AS stale, password_reset_until > now() AS resetting
     FROM auth_sessions WHERE access_hash = $1 AND revoked_at IS NULL AND access_expires_at > now()`, [tokenHash(token), TOUCH_SECONDS])
  if (!row) return null
  if (row.resetting === false) {
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [row.id])
    return null
  }
  if (row.stale) {
    await db.query(
      `UPDATE auth_sessions SET last_used_at = now(), access_expires_at = CASE WHEN kind = 'web' THEN LEAST($2, ${MAX_AGE}) ELSE access_expires_at END WHERE id = $1`,
      [row.id, secondsFromNow(WEB_SECONDS)])
  }
  return { id: row.id, userId: row.userId, kind: row.kind, resettingPassword: row.resetting === true }
}

export async function rotateSession(refreshToken: string): Promise<{ userId: string; session: AuthSession } | null> {
  const parts = splitRefresh(refreshToken)
  if (!parts) return null
  return tx(async (t) => {
    const row = await maybeOne<{ userId: string; refreshHash: string; prevHash: string | null; inGrace: boolean }>(t,
      `SELECT user_id AS "userId", refresh_hash AS "refreshHash", prev_refresh_hash AS "prevHash",
         COALESCE(rotated_at > now() - $2 * interval '1 second', false) AS "inGrace"
       FROM auth_sessions WHERE id = $1 AND kind = 'app' AND revoked_at IS NULL AND refresh_expires_at > now() FOR UPDATE`,
      [parts.id, REUSE_GRACE_SECONDS])
    if (!row) return null
    const given = tokenHash(parts.secret)
    if (!sameHash(given, row.refreshHash) && !(row.inGrace && sameHash(given, row.prevHash))) {
      await t.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [parts.id])
      return null
    }
    const token = newSecret()
    const refreshSecret = newSecret()
    const [{ expiresAt }] = await t.query<{ expiresAt: Date }>(
      `UPDATE auth_sessions SET access_hash = $2, access_expires_at = LEAST($3, ${MAX_AGE}), prev_refresh_hash = refresh_hash, refresh_hash = $4,
         rotated_at = now(), refresh_expires_at = LEAST($5, ${MAX_AGE}), last_used_at = now() WHERE id = $1 RETURNING access_expires_at AS "expiresAt"`,
      [parts.id, tokenHash(token), secondsFromNow(ACCESS_SECONDS), tokenHash(refreshSecret), secondsFromNow(REFRESH_SECONDS)])
    return { userId: row.userId, session: { token, refreshToken: `${parts.id}.${refreshSecret}`, expiresAt: new Date(expiresAt).toISOString() } }
  })
}

export async function takePasswordReset(db: Db, token: string | null): Promise<boolean> {
  if (!token) return false
  const rows = await db.query(
    `UPDATE auth_sessions SET password_reset_until = NULL WHERE access_hash = $1 AND password_reset_until > now() AND revoked_at IS NULL RETURNING id`, [tokenHash(token)])
  return rows.length > 0
}

interface PresentedSession { id: string; userId: string; revoked: boolean }

async function presentedSession(db: Db, token: string): Promise<PresentedSession | null> {
  const refresh = splitRefresh(token)
  if (refresh) {
    return maybeOne<PresentedSession>(db,
      `SELECT id, user_id AS "userId", revoked_at IS NOT NULL AS revoked FROM auth_sessions
       WHERE id = $1 AND (refresh_hash = $2 OR prev_refresh_hash = $2) FOR UPDATE`, [refresh.id, tokenHash(refresh.secret)])
  }
  return maybeOne<PresentedSession>(db,
    `SELECT id, user_id AS "userId", revoked_at IS NOT NULL AS revoked FROM auth_sessions WHERE access_hash = $1 FOR UPDATE`, [tokenHash(token)])
}

export async function revokeSession(db: Db, token: string, deviceToken: string | null = null): Promise<void> {
  await tx(async (t) => {
    const session = await presentedSession(t, token)
    if (!session) return
    if (!session.revoked) await t.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [session.id])
    const { clearOAuthLoginSessions } = await import('../mcp/oauth/users')
    await clearOAuthLoginSessions(t, session.userId)
    if (deviceToken) {
      await t.query(`DELETE FROM devices WHERE token = $1 AND user_id = $2 AND (registration_session = $3 OR registration_session IS NULL)`, [deviceToken, session.userId, session.id])
    }
  })
}

export async function revokeUserSessions(db: Db, userId: string, keepToken: string | null = null, disconnectAssistants = false): Promise<void> {
  await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND access_hash IS DISTINCT FROM $2`,
    [userId, keepToken ? tokenHash(keepToken) : null])
  const { clearOAuthLoginSessions } = await import('../mcp/oauth/users')
  await clearOAuthLoginSessions(db, userId)
  await db.query(`DELETE FROM devices WHERE user_id = $1`, [userId])
  if (disconnectAssistants) await revokeAssistantAccess(db, userId)
}

/** Credential-change disconnect (password reset, phone change): drops the
 *  user's assistant OAuth tokens and marks their connect grants revoked.
 *  Runs on the caller's handle with no nested transaction, so it is safe
 *  inside completeReset's tx. Never called on plain sign-out. */
export async function revokeAssistantAccess(db: Db, userId: string): Promise<void> {
  const revoked = await db.query(
    `UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING client_id`, [userId])
  await db.query(`DELETE FROM "oauthAccessToken" WHERE "userId" = $1`, [userId])
  await db.query(`DELETE FROM "oauthRefreshToken" WHERE "userId" = $1`, [userId])
  await db.query(`DELETE FROM "oauthConsent" WHERE "userId" = $1`, [userId])
  const { deletePreapprovals } = await import('../modules/connect/preapprovals')
  await deletePreapprovals(db, userId)
  if (revoked.length) {
    const { logMcpAudit } = await import('../mcp/auth')
    await logMcpAudit(db, { grantId: null, userId, tool: 'oauth', command: 'grant.revokeAll', input: { reason: 'credential_change' }, status: 'ok' })
  }
}

export async function resettingPassword(db: Db, token: string | null): Promise<boolean> {
  if (!token) return false
  return (await db.query(`SELECT 1 FROM auth_sessions WHERE access_hash = $1 AND password_reset_until > now() AND revoked_at IS NULL`, [tokenHash(token)])).length > 0
}

export async function pruneSessions(db: Db): Promise<number> {
  const gone = await db.query(
    `DELETE FROM auth_sessions WHERE revoked_at < now() - interval '1 day'
       OR (kind = 'app' AND refresh_expires_at < now()) OR (kind = 'web' AND access_expires_at < now()) RETURNING id`)
  await db.query(`DELETE FROM auth_codes WHERE expires_at < now() - interval '1 day'`)
  await pruneSignOutProofs(db)
  await db.query(`DELETE FROM password_change_proofs WHERE expires_at < now() - interval '1 day'`)
  return gone.length
}
