import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { CLIENT_KINDS, cleanProps, isEventName, isScreenName, isUuid } from '@/lib/activity'
import { currentActor } from '@/server/auth/session'
import { activitySink } from '@/server/activity/config'
import { afterActivity } from '@/server/activity/http'
import { enqueueActivity } from '@/server/activity/sink'
import { db } from '@/server/db'
import { fail } from '@/server/errors'
import { errorResponse, isSameOrigin, requestMeta } from '@/server/http'
import { enforceRateLimit } from '@/server/ratelimit'

const MAX_BYTES = 64 * 1024
const DAY_MS = 86_400_000
const CODE = /^[a-z][a-z0-9_]{0,39}$/
const APP_VERSION = /^[A-Za-z0-9 ._()/-]{1,40}$/

const Event = z.object({
  kind: z.enum(CLIENT_KINDS),
  name: z.string().max(80),
  ts: z.number().int().optional(),
  screen: z.string().max(41).optional(),
  durationMs: z.number().int().min(0).max(DAY_MS).optional(),
  ok: z.boolean().optional(),
  code: z.string().max(40).optional(),
  requestId: z.string().max(36).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
})

const Batch = z.object({
  source: z.enum(['web', 'ios']),
  sessionId: z.string().max(36),
  appVersion: z.string().max(40).optional(),
  events: z.array(Event).min(1).max(50),
})

export async function POST(req: NextRequest) {
  const meta = requestMeta(req)
  try {
    if (activitySink() === 'off') return NextResponse.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    if (!isSameOrigin(req)) throw fail.forbidden('Cross-site request blocked.')
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) throw fail.badRequest('Too much at once.')
    const text = await req.text()
    if (text.length > MAX_BYTES) throw fail.badRequest('Too much at once.')
    const actor = await currentActor().catch(() => null)
    await enforceRateLimit(db, `log:${actor?.userId ?? meta.ip ?? 'anon'}`, 120, 60)
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw fail.badRequest('Request body must be JSON.')
    }
    const parsed = Batch.safeParse(json)
    if (!parsed.success || !isUuid(parsed.data.sessionId)) throw fail.badRequest('Not a valid batch.')
    const batch = parsed.data
    const now = Date.now()
    const appVersion = batch.appVersion && APP_VERSION.test(batch.appVersion) ? batch.appVersion : null
    let kept = 0
    for (const e of batch.events) {
      if (!isEventName(e.name)) continue
      enqueueActivity({
        ts: new Date(e.ts && Math.abs(now - e.ts) < DAY_MS ? e.ts : now),
        source: batch.source,
        kind: e.kind,
        name: e.name,
        userId: actor?.userId ?? null,
        sessionId: batch.sessionId.toLowerCase(),
        requestId: isUuid(e.requestId) ? e.requestId.toLowerCase() : null,
        screen: isScreenName(e.screen) ? e.screen : null,
        durationMs: e.durationMs ?? null,
        ok: e.ok ?? null,
        code: e.code && CODE.test(e.code) ? e.code : null,
        appVersion,
        props: cleanProps(e.props, { client: true }),
      })
      kept++
    }
    afterActivity()
    return NextResponse.json({ data: { kept } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'activity.log_failed')
  }
}
