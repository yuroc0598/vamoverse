import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { errorResponse, requestMeta, requireSameSite } from '@/server/http'
import { revokeSession } from '@/server/auth/sessions'
import { dropWebSession, webCookieName } from '@/server/auth/web-session'

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireSameSite(req)
    const token = req.cookies.get(webCookieName())?.value
    if (token) await revokeSession(db, token)
    const response = NextResponse.json({ data: { ok: true } })
    dropWebSession(response)
    return response
  } catch (error) {
    return errorResponse(error, meta.requestId, 'auth.signout_failed')
  }
}
