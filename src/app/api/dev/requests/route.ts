import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { db } from '@/server/db'
import { countDevRequests } from '@/server/dev-requests'
import { fail } from '@/server/errors'
import { errorResponse, requireDevRequest, requestMeta } from '@/server/http'
import { findUserIdByContact, normalizePhone } from '@/server/modules/users/accounts'

const seconds = z.number().int().min(1).max(600)
const input = z.union([z.object({ email: z.email(), seconds }), z.object({ phone: z.string().trim().min(7).max(32), seconds })])

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireDevRequest(req)
    const parsed = input.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) throw fail.badRequest('Send an email or phone, and seconds from 1 to 600.')
    const contact = 'email' in parsed.data ? { email: parsed.data.email } : { phone: normalizePhone(parsed.data.phone) }
    const userId = await findUserIdByContact(db, contact)
    if (!userId) throw fail.notFound('Account')
    return NextResponse.json({ data: { count: countDevRequests(userId, parsed.data.seconds) } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'dev.requests_failed')
  }
}
