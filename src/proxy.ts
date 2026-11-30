import { NextResponse, type NextRequest } from 'next/server'
import { webCookieName, webCookieOptions } from '@/server/auth/web-session'

export async function proxy(request: NextRequest) {
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID()
  const headers = new Headers(request.headers)
  headers.set('x-request-id', requestId)
  headers.set('x-pathname', request.nextUrl.pathname + request.nextUrl.search)
  const response = NextResponse.next({ request: { headers } })

  const session = request.cookies.get(webCookieName())?.value
  if (session && request.method === 'GET' && !request.nextUrl.pathname.startsWith('/api/')) {
    response.cookies.set(webCookieName(), session, webCookieOptions())
  }

  response.headers.set('x-request-id', requestId)
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/webhooks).*)'],
}
