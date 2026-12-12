import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resolveAuth } from '@/server/auth/session'
import { fail } from '@/server/errors'
import { errorResponse, isSameOrigin, requestMeta, requireSameSite } from '@/server/http'
import { revokeAllAssistantGrants } from '@/server/mcp/oauth/revoke'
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
    const { revoked } = await revokeAllAssistantGrants(db, auth.actor.userId)
    return NextResponse.json({ data: { revoked } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'assistant.grants.revokeAll.failed')
  }
}
