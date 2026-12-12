import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resolveAuth } from '@/server/auth/session'
import { fail } from '@/server/errors'
import { errorResponse, isSameOrigin, requestMeta, requireSameSite } from '@/server/http'
import { revokeAssistantGrant } from '@/server/mcp/oauth/revoke'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export async function POST(req: NextRequest): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const meta = requestMeta(req)
  try {
    if (!isSameOrigin(req)) throw fail.forbidden('Cross-site request blocked.')
    const auth = await resolveAuth()
    if (!auth) throw fail.unauthorized()
    requireSameSite(req, { json: true })
    const body = (await req.json().catch(() => {
      throw fail.badRequest('Request body must be JSON.')
    })) as { clientId?: string }
    if (!body.clientId) throw fail.badRequest('clientId is required.', { reason: 'invalid_request' })
    const { revoked } = await revokeAssistantGrant(db, auth.actor.userId, body.clientId)
    return NextResponse.json({ data: { revoked } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'assistant.grants.revoke.failed')
  }
}
