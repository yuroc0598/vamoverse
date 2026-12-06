import type { NextRequest, NextResponse } from 'next/server'
import type { AuthSession } from './sessions'
import { WEB_SECONDS } from './sessions'

const SESSION_COMMANDS = new Set(['auth.verifyCode', 'auth.verifyIntentCode', 'auth.completeSignUp', 'auth.completeReset', 'auth.signIn', 'auth.refresh'])

const production = () => process.env.NODE_ENV === 'production'

export const webCookieName = () => (production() ? '__Host-vamo_session' : 'vamo_session')

export const webCookieOptions = (maxAge = WEB_SECONDS) => ({ httpOnly: true, secure: production(), sameSite: 'lax' as const, path: '/', maxAge })

export const isBrowser = (req: NextRequest) => Boolean(req.headers.get('origin'))

export function sessionOf(name: string, result: unknown): AuthSession | null {
  if (!SESSION_COMMANDS.has(name) || !result || typeof result !== 'object' || !('session' in result)) return null
  return (result as { session: AuthSession }).session
}

export function keepWebSession(response: NextResponse, session: AuthSession): void {
  const maxAge = Math.max(0, Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000))
  response.cookies.set(webCookieName(), session.token, webCookieOptions(maxAge))
}

export function dropWebSession(response: NextResponse): void {
  response.cookies.set(webCookieName(), '', webCookieOptions(0))
}
