import { NextResponse, type NextRequest } from 'next/server'
import { ERROR_REASONS } from '@/lib/format'
import { chatBoundaryMatches } from '@/server/auth/chat-boundary'
import { authForToken } from '@/server/auth/token-actor'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, requestMeta, requireSameSite } from '@/server/http'
import { revokeSession } from '@/server/auth/sessions'
import { dropWebSession, webCookieName } from '@/server/auth/web-session'

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireSameSite(req)
    const token = req.cookies.get(webCookieName())?.value
    const given = req.headers.get('x-vamo-session-boundary')
    if (given !== null) {
      const found = token ? await authForToken(db, token) : null
      if (found && !chatBoundaryMatches(found.authSessionKey, given)) throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
      if (token) await revokeSession(db, token)
      return NextResponse.json({ data: { ok: true } })
    }
    if (token) await revokeSession(db, token)
    const response = NextResponse.json({ data: { ok: true } })
    dropWebSession(response)
    return response
  } catch (error) {
    return errorResponse(error, meta.requestId, 'auth.signout_failed')
  }
}
