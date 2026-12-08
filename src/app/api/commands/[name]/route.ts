import { NextResponse, after, type NextRequest } from 'next/server'
import { chatBoundaryMatches } from '@/server/auth/chat-boundary'
import { bearerToken, resolveAuth } from '@/server/auth/session'
import { ERROR_REASONS } from '@/lib/format'
import { getCommand, runCommand } from '@/server/commands/run'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { isAdultQrCommand } from '@/server/modules/connections/qr-commands'
import { isCalendarProviderFeedCommand } from '@/server/modules/calendar/provider-feed-commands'
import { logger } from '@/lib/logger'
import { db } from '@/server/db'
import { AppError, fail } from '@/server/errors'
import { errorResponse, isSameOrigin, markPrivate, requestMeta, requireSameSite } from '@/server/http'
import { enforceRateLimit } from '@/server/ratelimit'
import { noteDevRequest } from '@/server/dev-requests'
import { dropWebSession, isBrowser, keepWebSession, sessionOf, webCookieName } from '@/server/auth/web-session'
import { activityTrace, afterActivity } from '@/server/activity/http'
import { recordCommandFailed } from '@/server/activity/record'

export const maxDuration = 300

const PRIVATE_WHEN_SIGNED_IN = new Set(['schedule.public', 'messages.searchThread', 'messages.openSearchHit', 'find.search', 'players.search', 'players.profile'])
const SIGN_IN_COMMANDS = new Set(['auth.start', 'auth.sendCode', 'auth.verifyCode', 'auth.sendIntentCode', 'auth.verifyIntentCode', 'auth.completeSignUp', 'auth.signIn', 'auth.refresh', 'auth.signOut', 'auth.signOutWithProof'])

export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const name = (await params).name
  const qr = isAdultQrCommand(name)
  const providerFeed = isCalendarProviderFeedCommand(name)
  const quiet = qr || providerFeed
  const meta = requestMeta(req)
  const trace = quiet ? {} : activityTrace(req)
  const started = performance.now()
  let ran = false
  if (!quiet) afterActivity()
  try {
    if (!isSameOrigin(req)) throw fail.forbidden('Cross-site request blocked.')
    const bearer = bearerToken(req.headers.get('authorization'))
    const cookie = bearer === undefined ? req.cookies.get(webCookieName())?.value : undefined
    if (cookie) requireSameSite(req, { json: true })
    const auth = await resolveAuth()
    const actor = auth?.actor ?? null
    if (qr && auth?.via === 'cookie' && !chatBoundaryMatches(auth.authSessionKey, req.headers.get('x-vamo-qr-session'))) {
      throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
    }
    if (actor && !quiet) noteDevRequest(actor.userId)
    if (!actor && bearer && !SIGN_IN_COMMANDS.has(name)) throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_expired' })
    await enforceRateLimit(db, `cmd:${actor?.userId ?? meta.ip ?? 'anon'}`, 240, 60)
    const body = await req.json().catch(() => {
      throw fail.badRequest('Request body must be JSON.')
    })
    const browser = isBrowser(req)
    ran = true
    const result = await runCommand(name, body, { actor, token: bearer || cookie || null, client: browser ? 'web' : 'app', authKind: auth?.kind ?? null, authVia: auth?.via ?? null, authSessionKey: auth?.authSessionKey ?? null, ...meta, ...trace })
    const def = getCommand(name)
    if (def?.mutates && def.pumpsDelivery !== false && (!qr || (result as { state?: unknown } | null)?.state === 'sent')) after(() => deliverPending(db).catch(() => undefined))
    const session = sessionOf(name, result)
    if (session && browser) {
      const response = NextResponse.json({ data: { ...(result as object), session: null } })
      keepWebSession(response, session)
      return response
    }
    const response = NextResponse.json({ data: result ?? null })
    if (quiet || (actor && PRIVATE_WHEN_SIGNED_IN.has(name))) markPrivate(response.headers, ['Authorization', 'Cookie'])
    if (providerFeed) response.headers.set('Referrer-Policy', 'no-referrer')
    if (name === 'auth.signOut' && browser) dropWebSession(response)
    return response
  } catch (error) {
    if (!ran && !quiet) recordCommandFailed(name, { actor: null, client: isBrowser(req) ? 'web' : 'app', requestId: meta.requestId, ...trace }, performance.now() - started, error)
    if (providerFeed && !(error instanceof AppError)) logger.error('calendar.provider_feed_command_failed')
    const response = quiet && !(error instanceof AppError)
      ? NextResponse.json({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } }, { status: 500 })
      : errorResponse(error, meta.requestId, 'commands.failed')
    if (quiet) markPrivate(response.headers, ['Authorization', 'Cookie'])
    if (providerFeed) response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  }
}
