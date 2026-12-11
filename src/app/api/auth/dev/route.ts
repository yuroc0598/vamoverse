import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { keepWebSession } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, requireDevRequest, requestMeta } from '@/server/http'
import { newId } from '@/server/ids'
import { ensureActor, findUserIdByContact, normalizePhone } from '@/server/modules/users/accounts'
import { devPrepare, devSession } from '@/server/modules/users/auth'

const options = { name: z.string().trim().max(80).optional(), verify: z.boolean().nullish().transform((v) => v ?? true), ttlSeconds: z.number().int().min(5).max(60 * 60 * 24 * 30).nullish().transform((v) => v ?? undefined) }
const input = z.union([
  z.object({ email: z.email(), ...options }),
  z.object({ phone: z.string().trim().min(7).max(32), ...options }),
])

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireDevRequest(req)
    const parsed = input.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) throw fail.badRequest('Enter a valid email or phone number.')
    const { name, verify, ttlSeconds } = parsed.data
    const contact = 'email' in parsed.data ? { email: parsed.data.email } : { phone: normalizePhone(parsed.data.phone) }
    const userId = (await findUserIdByContact(db, contact)) ?? newId('usr')
    const actor = await ensureActor(db, { id: userId, ...contact, name, phoneConfirmed: 'phone' in contact })
    if (verify && (!actor.phoneVerified || actor.next === 'setPassword' || actor.needsRatingOrTier)) await devPrepare(db, userId)
    const session = await devSession(db, userId, 'app', ttlSeconds)
    const response = NextResponse.json({ data: { ok: true, ...session } })
    keepWebSession(response, await devSession(db, userId, 'web', ttlSeconds))
    return response
  } catch (error) {
    return errorResponse(error, meta.requestId, 'auth.dev_failed')
  }
}
