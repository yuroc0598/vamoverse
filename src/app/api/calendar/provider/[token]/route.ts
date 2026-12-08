import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { requestMeta } from '@/server/http'
import { feedItems, renderFeed } from '@/server/modules/calendar/feed'
import { markProviderFeedServed, resolveProviderFeedRequest } from '@/server/modules/calendar/provider-feed'
import { logger } from '@/lib/logger'

const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }
const missing = () => new NextResponse('Not found', { status: 404, headers: privateHeaders })
const limited = () => new NextResponse('Too many requests', { status: 429, headers: { ...privateHeaders, 'Retry-After': '3600' } })

type FeedRoute = { params: Promise<{ token: string }> }

async function serve(req: NextRequest, { params }: FeedRoute, head: boolean) {
  try {
    const resolved = await resolveProviderFeedRequest(db, (await params).token, requestMeta(req).ip)
    if (resolved.status === 'limited') return limited()
    if (resolved.status === 'missing') return missing()
    const headers = { ...privateHeaders, 'Content-Type': 'text/calendar; charset=utf-8' }
    if (head) return new NextResponse(null, { headers })
    const ics = renderFeed(await feedItems(db, resolved.userId), 'Tennis')
    const response = new NextResponse(ics, { headers })
    // A stale in-flight GET cannot update a replacement link or return its rendered body.
    if (!(await markProviderFeedServed(db, resolved.hash, resolved.userId))) return missing()
    return response
  } catch {
    // Do not attach request, error details, params or URL to this event.
    logger.error('calendar.provider_feed_failed')
    return new NextResponse('Calendar feed unavailable', { status: 500, headers: privateHeaders })
  }
}

export const GET = (req: NextRequest, ctx: FeedRoute) => serve(req, ctx, false)
export const HEAD = (req: NextRequest, ctx: FeedRoute) => serve(req, ctx, true)
