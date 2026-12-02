import { NextResponse, type NextRequest } from 'next/server'
import { bearerToken } from '@/server/auth/session'
import { actorForToken } from '@/server/auth/token-actor'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { errorResponse, requestMeta } from '@/server/http'
import { getPhoto } from '@/server/modules/photos/photos'

const notFound = () => new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const meta = requestMeta(req)
  try {
    const bearer = bearerToken(req.headers.get('authorization'))
    const token = bearer === undefined ? req.cookies.get(webCookieName())?.value : bearer
    const viewer = token ? await actorForToken(db, token) : null
    const photo = await getPhoto(db, (await params).id, viewer)
    if (!photo) return notFound()
    const headers: Record<string, string> = photo.protectedKid
      ? { 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie' }
      : { 'Cache-Control': 'private, max-age=31536000, immutable' }
    return new NextResponse(new Uint8Array(photo.bytes), { headers: { 'Content-Type': photo.contentType, 'X-Content-Type-Options': 'nosniff', ...headers } })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'photos.get_failed')
  }
}
