import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { errorResponse, requestMeta } from '@/server/http'
import { getPhoto } from '@/server/modules/photos/photos'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const meta = requestMeta(req)
  try {
    const photo = await getPhoto(db, (await params).id)
    if (!photo) return new NextResponse('Not found', { status: 404 })
    return new NextResponse(new Uint8Array(photo.bytes), {
      headers: { 'Content-Type': photo.contentType, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch (error) {
    return errorResponse(error, meta.requestId, 'photos.get_failed')
  }
}
