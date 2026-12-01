import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { errorResponse, requestMeta } from '@/server/http'
import { feedItems, renderFeed, resolveFeedRequest } from '@/server/modules/calendar/feed'
import { maybeOne } from '@/server/db'

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const meta = requestMeta(req)
  try {
    const token = (await params).token.replace(/\.ics$/, '')
    const resolved = await resolveFeedRequest(db, token, meta.ip)
    if (resolved.status === 'limited') return new NextResponse('Too many requests', { status: 429, headers: { 'Retry-After': '3600' } })
    if (resolved.status === 'missing') return new NextResponse('Not found', { status: 404 })
    const userId = resolved.userId
    const user = await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [userId])
    const ics = renderFeed(await feedItems(db, userId), user?.name ?? 'Schedule')
    return new NextResponse(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300' } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'calendar.feed_failed')
  }
}
