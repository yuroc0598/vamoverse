import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resolveAuth } from '@/server/auth/session'
import { fail } from '@/server/errors'
import { errorResponse, requestMeta } from '@/server/http'
import { listAssistantGrants } from '@/server/mcp/oauth/grants'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export async function GET(req: NextRequest): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const meta = requestMeta(req)
  try {
    const auth = await resolveAuth()
    if (!auth) throw fail.unauthorized()
    return NextResponse.json({ data: { grants: await listAssistantGrants(db, auth.actor.userId) } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'assistant.grants.list.failed')
  }
}
