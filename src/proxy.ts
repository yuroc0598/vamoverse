import { NextResponse, type NextRequest } from 'next/server'
import { isRemoteBackend } from '@/web/config'
import { webCookieName, webCookieOptions } from '@/web/cookies'
import { signedVisitor, VISITOR_HEADER } from '@/web/visitor'
import { isUuid } from '@/lib/activity'
import { isQrContinuation, isQrPath, qrCodeAt } from '@/lib/adult-qr'

export async function proxy(request: NextRequest) {
  const sent = request.headers.get('x-request-id')
  const requestId = isUuid(sent) ? sent.toLowerCase() : crypto.randomUUID()
  const headers = new Headers(request.headers)
  headers.set('x-request-id', requestId)
  headers.delete('x-vamo-internal-key')
  if (isRemoteBackend()) headers.set(VISITOR_HEADER, signedVisitor(request.headers))
  else headers.delete(VISITOR_HEADER)
  const { pathname, search, searchParams } = request.nextUrl
  const qr = isQrPath(pathname)
  const code = qr ? qrCodeAt(pathname) : null
  const providerFeed = pathname === '/api/calendar/provider' || pathname.startsWith('/api/calendar/provider/')
  const privateNavigation = providerFeed || qr || isQrContinuation(pathname, searchParams.get('next'))
  headers.set('x-pathname', qr ? (code ? `/q/${code}` : '/q') : providerFeed ? '/api/calendar/provider' : pathname + search)
  const invalid = qr && !code
  const destination = request.nextUrl.clone()
  destination.pathname = '/q/invalid'
  destination.search = ''
  const response = invalid ? NextResponse.rewrite(destination, { request: { headers } }) : NextResponse.next({ request: { headers } })
  if (privateNavigation) {
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
  }

  const session = request.cookies.get(webCookieName())?.value
  if (session && request.method === 'GET' && !request.nextUrl.pathname.startsWith('/api/') && !request.nextUrl.pathname.startsWith('/v1/')) {
    response.cookies.set(webCookieName(), session, webCookieOptions())
  }

  response.headers.set('x-request-id', requestId)
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/webhooks).*)'],
}
