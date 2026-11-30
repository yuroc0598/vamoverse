import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { maybeOne, db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, requireDevRequest, requestMeta } from '@/server/http'
import { findUserIdByContact } from '@/server/modules/users/accounts'

const input = z.object({ email: z.email() })

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireDevRequest(req)
    const parsed = input.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) throw fail.badRequest('Send an email.')
    const userId = await findUserIdByContact(db, { email: parsed.data.email })
    if (!userId) throw fail.notFound('Account')
    const row = await maybeOne<{ count: number }>(db, `SELECT count FROM rate_limits WHERE key = $1`, [`dev-refresh:${userId}`])
    return NextResponse.json({ data: { count: row?.count ?? 0 } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'dev.refreshes_failed')
  }
}
