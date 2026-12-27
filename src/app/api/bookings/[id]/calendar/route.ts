import { NextResponse, type NextRequest } from 'next/server'
import { errorResponse, requestMeta } from '@/server/http'
import { bookingUrl } from '@/server/modules/bookings/links'
import { sessionsInvite } from '@/server/modules/notifications/ics'
import { seriesCalendar } from '@/server/modules/bookings/calendar'
import { ask } from '@/web/ask'
import { getBooking } from '@/api/sdk.gen'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const meta = requestMeta(req)
  try {
    const { id } = await params
    const token = req.nextUrl.searchParams.get('t')
    const detail = await ask(getBooking, { path: { bookingId: id }, ...(token ? { headers: { 'X-Link-Token': token } } : {}) })
    const cancelled = ['cancelled', 'late_cancelled', 'declined', 'expired', 'withdrawn', 'superseded'].includes(detail.booking.status)
    const items = cancelled ? [] : await seriesCalendar(detail.booking as Parameters<typeof seriesCalendar>[0])
    const ics = sessionsInvite(items.length ? items : [{ session: detail.session, uid: detail.booking.id, url: bookingUrl(detail.booking.id), cancelled }], cancelled)
    return new NextResponse(ics, {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="vamoverse-${id.slice(-8)}.ics"` },
    })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'bookings.calendar_failed')
  }
}
