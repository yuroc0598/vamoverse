import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resolveAuth } from '@/server/auth/session'
import { fail } from '@/server/errors'
import { errorResponse, isSameOrigin, requestMeta, requireSameSite } from '@/server/http'
import { approveAssistantConsent, denyAssistantConsent } from '@/server/mcp/oauth/consent'
import { getOAuthClient } from '@/server/mcp/oauth/grants'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export async function GET(req: NextRequest): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const meta = requestMeta(req)
  try {
    const auth = await resolveAuth()
    if (!auth) throw fail.unauthorized()
    const clientId = new URL(req.url).searchParams.get('client_id')
    if (!clientId) throw fail.badRequest('client_id is required.', { reason: 'invalid_request' })
    const client = await getOAuthClient(db, clientId)
    if (!client) throw fail.badRequest('Unknown assistant client.', { reason: 'invalid_client' })
    return NextResponse.json({ data: client })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'assistant.consent.preview.failed')
  }
}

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
    })) as { action?: string; clientId?: string; scope?: string; oauthQuery?: string; claims?: unknown }
    if (!body.clientId) throw fail.badRequest('clientId is required.', { reason: 'invalid_request' })
    const cookie = req.headers.get('cookie') ?? ''
    if (body.action === 'approve') {
      const { url } = await approveAssistantConsent(
        db,
        auth.actor.userId,
        { clientId: body.clientId, scope: body.scope, oauthQuery: body.oauthQuery, claims: body.claims },
        cookie,
      )
      return NextResponse.json({ data: { url } })
    }
    if (body.action === 'deny') {
      const { url } = await denyAssistantConsent(
        db,
        auth.actor.userId,
        { clientId: body.clientId, oauthQuery: body.oauthQuery },
        cookie,
      )
      return NextResponse.json({ data: { url } })
    }
    throw fail.badRequest('action must be approve or deny.', { reason: 'invalid_request' })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'assistant.consent.failed')
  }
}
