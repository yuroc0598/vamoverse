import { timingSafeEqual } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { devKey, devToolsEnabled } from './config'
import { AppError, fail } from './errors'
import { logger } from '@/lib/logger'

export function requestMeta(req: NextRequest) {
  return {
    requestId: req.headers.get('x-request-id') || crypto.randomUUID(),
    ip: req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || null,
    userAgent: req.headers.get('user-agent'),
  }
}

export function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === (req.headers.get('x-forwarded-host') || req.headers.get('host'))
  } catch {
    return false
  }
}

export function requireSameSite(req: NextRequest, opts: { json?: boolean } = {}): void {
  const fromOurPage = req.headers.get('origin') ? isSameOrigin(req) : req.headers.get('sec-fetch-site') === 'same-origin'
  const json = !opts.json || (req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')
  if (!fromOurPage || !json) throw fail.forbidden('Cross-site request blocked.')
}

export function errorResponse(error: unknown, requestId: string, event: string): NextResponse {
  if (error instanceof AppError) {
    return NextResponse.json({ error: { code: error.code, message: error.message, details: error.details } }, { status: error.status })
  }
  logger.error(event, { requestId, error })
  return NextResponse.json({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } }, { status: 500 })
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'])

function hostName(host: string): string {
  return host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:\d+$/, '')
}

function fromThisMachine(req: NextRequest): boolean {
  const host = req.headers.get('host') ?? new URL(req.url).host
  const callers = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return LOOPBACK.has(hostName(host)) && callers.every((c) => LOOPBACK.has(c))
}

export function requireDevRequest(req: NextRequest): void {
  const key = devKey()
  const sent = Buffer.from(req.headers.get('x-vamo-dev-key') ?? '')
  const keyOk = key ? sent.length === Buffer.byteLength(key) && timingSafeEqual(sent, Buffer.from(key)) : fromThisMachine(req)
  if (!devToolsEnabled() || !isSameOrigin(req) || !keyOk) throw fail.notFound('Page')
}

export function markPrivate(headers: Headers, vary: string[]): void {
  const have = (headers.get('Cache-Control') ?? '').split(',').map((d) => d.trim()).filter(Boolean)
  const lower = new Set(have.map((d) => d.toLowerCase().split('=')[0]))
  for (const directive of ['private', 'no-store']) if (!lower.has(directive)) have.push(directive)
  headers.set('Cache-Control', have.join(', '))
  const varies = (headers.get('Vary') ?? '').split(',').map((v) => v.trim()).filter(Boolean)
  const seen = new Set(varies.map((v) => v.toLowerCase()))
  for (const name of vary) if (!seen.has(name.toLowerCase())) varies.push(name)
  headers.set('Vary', varies.join(', '))
}
