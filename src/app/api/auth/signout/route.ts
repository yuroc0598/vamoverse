import { NextResponse, type NextRequest } from 'next/server'
import { ERROR_REASONS } from '@/lib/format'
import { chatBoundaryMatches } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, requestMeta, requireSameSite } from '@/server/http'
import { revokeSession } from '@/server/auth/sessions'
import { dropWebSession, webCookieName } from '@/server/auth/web-session'

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireSameSite(req)
    const given = req.headers.get('x-vamo-session-boundary')
    const auth = given === null ? null : await resolveAuth()
    if (auth?.via === 'cookie' && !chatBoundaryMatches(auth.authSessionKey, given)) throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
    const token = req.cookies.get(webCookieName())?.value
    if (token) await revokeSession(db, token)
    const response = NextResponse.json({ data: { ok: true } })
    dropWebSession(response)
    return response
  } catch (error) {
    return errorResponse(error, meta.requestId, 'auth.signout_failed')
  }
}
