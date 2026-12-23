import { NextResponse, type NextRequest } from 'next/server'
import { errorResponse, requestMeta } from '@/server/http'
import { registrationUrl } from '@/server/modules/events/links'
import { eventInvite } from '@/server/modules/notifications/ics'
import { ask } from '@/web/ask'
import { getRegistration } from '@/api/sdk.gen'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const meta = requestMeta(req)
  try {
    const { id } = await params
    const token = req.nextUrl.searchParams.get('t')
    const d = await ask(getRegistration, { path: { registrationId: id }, ...(token ? { headers: { 'X-Link-Token': token } } : {}) })
    const ics = eventInvite({ id: d.event.id, title: d.event.title, organizer: d.hosts[0]?.name ?? 'Vamoverse', location: d.event.locationName, url: registrationUrl(id) },
      d.days, { uid: id, cancelled: ['cancelled', 'withdrawn', 'expired', 'declined'].includes(d.registration.status) })
    return new NextResponse(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="vamoverse-${id.slice(-8)}.ics"` } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'registrations.calendar_failed')
  }
}
