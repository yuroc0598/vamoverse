import { tx, type Db } from '../../db'
import { logMcpAudit } from '../auth'
import { clearOAuthLoginSessions } from './users'
import { deletePreapprovals, familyForClient } from '../../modules/connect/preapprovals'

export async function revokeAssistantGrant(dbh: Db, userId: string, clientId: string): Promise<{ revoked: boolean }> {
  return tx(async (t) => {
    const updated = await t.query<{ clientId: string }>(
      `UPDATE assistant_grants SET revoked_at = now()
        WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL
        RETURNING client_id AS "clientId"`,
      [userId, clientId],
    )
    await t.query(`DELETE FROM "oauthAccessToken" WHERE "userId" = $1 AND "clientId" = $2`, [userId, clientId])
    await t.query(`DELETE FROM "oauthRefreshToken" WHERE "userId" = $1 AND "clientId" = $2`, [userId, clientId])
    await t.query(`DELETE FROM "oauthConsent" WHERE "userId" = $1 AND "clientId" = $2`, [userId, clientId])
    // Disconnect burns the pre-approval with the tokens.
    await deletePreapprovals(t, userId, (await familyForClient(t, clientId)) ?? undefined)
    if (updated.length) {
      await logMcpAudit(t, {
        grantId: clientId,
        userId,
        tool: 'oauth',
        command: 'grant.revoke',
        input: { clientId },
        status: 'ok',
      })
    }
    return { revoked: updated.length > 0 }
  })
}

export async function revokeAllAssistantGrants(dbh: Db, userId: string): Promise<{ revoked: number }> {
  return tx(async (t) => {
    const updated = await t.query<{ clientId: string }>(
      `UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING client_id AS "clientId"`,
      [userId],
    )
    await t.query(`DELETE FROM "oauthAccessToken" WHERE "userId" = $1`, [userId])
    await t.query(`DELETE FROM "oauthRefreshToken" WHERE "userId" = $1`, [userId])
    await t.query(`DELETE FROM "oauthConsent" WHERE "userId" = $1`, [userId])
    await deletePreapprovals(t, userId)
    await clearOAuthLoginSessions(t, userId)
    await logMcpAudit(t, {
      grantId: null,
      userId,
      tool: 'oauth',
      command: 'grant.revokeAll',
      input: { clients: updated.map((r) => r.clientId) },
      status: 'ok',
    })
    return { revoked: updated.length }
  })
}
