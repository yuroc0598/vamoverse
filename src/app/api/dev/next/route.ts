import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, requireDevRequest, requestMeta } from '@/server/http'
import { findUserIdByContact, loadActor } from '@/server/modules/users/accounts'

const input = z.object({ email: z.email(), next: z.enum(['setPassword', 'setup']) })

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    requireDevRequest(req)
    const parsed = input.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) throw fail.badRequest('Send an email and next: setPassword or setup.')
    const userId = await findUserIdByContact(db, { email: parsed.data.email })
    if (!userId) throw fail.notFound('Account')
    const column = parsed.data.next === 'setPassword' ? 'password_set_at' : 'onboarded_at'
    await db.query(`UPDATE users SET ${column} = NULL, updated_at = now() WHERE id = $1`, [userId])
    return NextResponse.json({ data: { ok: true, next: (await loadActor(db, userId))!.next } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'dev.next_failed')
  }
}
