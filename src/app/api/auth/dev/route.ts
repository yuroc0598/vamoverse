import { timingSafeEqual } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { DEV_SESSION_COOKIE, createDevSession } from '@/server/auth/dev-session'
import { authMode, devKey } from '@/server/config'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, isSameOrigin, requestMeta } from '@/server/http'
import { newId } from '@/server/ids'
import { ensureActor, findUserIdByContact, normalizePhone } from '@/server/modules/users/accounts'
import { devAutoVerify } from '@/server/modules/users/phone'

const options = { name: z.string().trim().max(80).optional(), verify: z.boolean().default(true) }
const input = z.union([
  z.object({ email: z.email(), ...options }),
  z.object({ phone: z.string().trim().min(7).max(32), ...options }),
])

function devKeyMatches(req: NextRequest): boolean {
  const key = devKey()
  if (!key) return true
  const sent = Buffer.from(req.headers.get('x-vamo-dev-key') ?? '')
  const want = Buffer.from(key)
  return sent.length === want.length && timingSafeEqual(sent, want)
}

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    if (authMode() !== 'dev' || !isSameOrigin(req) || !devKeyMatches(req)) throw fail.notFound('Page')
    const parsed = input.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) throw fail.badRequest('Enter a valid email or phone number.')
    const { name, verify } = parsed.data
    const contact = 'email' in parsed.data ? { email: parsed.data.email } : { phone: normalizePhone(parsed.data.phone) }
    const userId = (await findUserIdByContact(db, contact)) ?? newId('usr')
    const actor = await ensureActor(db, { id: userId, ...contact, name, phoneConfirmed: 'phone' in contact })
    if (verify && (!actor.phoneVerified || actor.askTexts || actor.needsRatingOrTier)) await devAutoVerify(db, userId)
    const session = createDevSession(userId)
    const response = NextResponse.json({ data: { ok: true, token: session.value } })
    response.cookies.set(DEV_SESSION_COOKIE, session.value, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: session.maxAge })
    return response
  } catch (error) {
    return errorResponse(error, meta.requestId, 'auth.dev_failed')
  }
}
