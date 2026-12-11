import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resolveAuth } from '@/server/auth/session'
import { appUrl } from '@/server/config'
import { OAUTH_BASE_PATH } from '@/server/mcp/oauth/config'
import { createOAuthLoginSession, ensureOAuthUser, oauthSessionCookie } from '@/server/mcp/oauth/users'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export async function GET(req: NextRequest): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const incoming = new URL(req.url)
  const authorizeUrl = `${appUrl()}${OAUTH_BASE_PATH}/oauth2/authorize${incoming.search}`
  const auth = await resolveAuth()
  if (!auth) {
    return NextResponse.redirect(`${appUrl()}/login?next=${encodeURIComponent(`/api/oauth/oauth2/authorize${incoming.search}`)}`)
  }
  await ensureOAuthUser(db, { id: auth.actor.userId, email: auth.actor.email, name: auth.actor.displayName })
  const session = await createOAuthLoginSession(auth.actor.userId)
  const response = NextResponse.redirect(authorizeUrl)
  response.headers.append('set-cookie', oauthSessionCookie(session.token))
  return response
}
