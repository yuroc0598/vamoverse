import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { appUrl } from '@/server/config'
import { logMcpAudit } from '@/server/mcp/auth'
import { OAUTH_BASE_PATH } from '@/server/mcp/oauth/config'
import { getOAuthAuth } from '@/server/mcp/oauth/instance'
import { consentBlockFor } from '@/server/mcp/oauth/minor'
import { revokeAssistantGrant } from '@/server/mcp/oauth/revoke'
import { resolveOAuthToken } from '@/server/mcp/oauth/tokens'
import { connectorOffResponse } from '@/server/modules/connect/flag'

function delegate(req: NextRequest, body: string): Promise<Response> {
  return getOAuthAuth().handler(
    new Request(`${appUrl()}${OAUTH_BASE_PATH}/oauth2/token`, {
      method: 'POST',
      headers: {
        'content-type': req.headers.get('content-type') ?? 'application/x-www-form-urlencoded',
        ...(req.headers.get('authorization') ? { authorization: req.headers.get('authorization')! } : {}),
      },
      body,
    }),
  )
}

export async function POST(req: NextRequest): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const rawBody = await req.text()
  const contentType = req.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/x-www-form-urlencoded')) {
    return delegate(req, rawBody)
  }
  let params: URLSearchParams
  try {
    params = new URLSearchParams(rawBody)
  } catch {
    return delegate(req, rawBody)
  }
  if (params.get('grant_type') !== 'refresh_token' || !params.get('refresh_token')) {
    return delegate(req, rawBody)
  }
  const refreshToken = params.get('refresh_token')!
  const resolved = await resolveOAuthToken(db, refreshToken)
  if (!resolved) return delegate(req, rawBody)
  const block = await consentBlockFor(db, resolved.userId)
  if (block.blocked) {
    await revokeAssistantGrant(db, resolved.userId, resolved.clientId)
    return NextResponse.json(
      { error: 'access_denied', error_description: 'Assistant access needs an adult account.' },
      { status: 400 },
    )
  }
  const res = await delegate(req, rawBody)
  const payload = (await res.clone().json().catch(() => null)) as { error?: string } | null
  if (res.ok) {
    await logMcpAudit(db, {
      grantId: resolved.clientId,
      userId: resolved.userId,
      tool: 'oauth',
      command: 'token.refresh',
      input: { clientId: resolved.clientId },
      status: 'ok',
    })
  } else {
    await logMcpAudit(db, {
      grantId: resolved.clientId,
      userId: resolved.userId,
      tool: 'oauth',
      command: 'token.refresh',
      input: { clientId: resolved.clientId },
      status: 'error',
      errorReason: payload?.error ?? 'refresh_failed',
    })
  }
  return res
}
