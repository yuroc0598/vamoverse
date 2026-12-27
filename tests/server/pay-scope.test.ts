import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { payScopeOf } from '@/server/auth/pay-scope'
import { createSession } from '@/server/auth/sessions'
import { authForToken } from '@/server/auth/token-actor'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, openPayWindow } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: BookingPage } = await import('@/app/(public)/b/[id]/page')
const { BookingDetails } = await import('@/app/(public)/b/[id]/booking-details')
const { BookingActions } = await import('@/app/(public)/b/[id]/booking-actions')
const { HowToPayCard } = await import('@/components/how-to-pay')

beforeEach(resetDb)

const SHAPE = /^[A-Za-z0-9_-]{22}$/

async function directBooking(user?: Awaited<ReturnType<typeof makeUser>>, title = 'Private lesson', startTime = '18:00') {
  const coach = await makeProvider()
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis', zelleContact: 'alex@example.com' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title, kind: 'private', capacity: 1, priceCents: 6000, methods: ['card', 'venmo'], startTime })
  const player = user ?? await makeUser('Ravi Patel')
  const { booking, manageUrl } = await as(player)('bookings.create', { sessionId, method: 'venmo' })
  await openPayWindow(sessionId)
  return { player, bookingId: booking.id, token: new URL(manageUrl, 'http://x').searchParams.get('t')!, coach, sessionId }
}

const webSession = async (userId: string) => {
  const session = await createSession(db, userId, 'web')
  const auth = (await authForToken(db, session.token))!
  return { cookie: `${webCookieName()}=${session.token}`, token: session.token, key: auth.authSessionKey, userId }
}

const appSession = async (userId: string) => {
  const session = await createSession(db, userId, 'app')
  return { bearer: `Bearer ${session.token}`, token: session.token }
}

type Node = ReactElement<{ children?: unknown }>
function findCards(node: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findCards(n, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === HowToPayCard) out.push(el)
    findCards(el.props?.children, out)
  }
  return out
}

function findDetails(node: unknown): Node | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = findDetails(n)
      if (found) return found
    }
    return null
  }
  if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === BookingDetails) return el
    return findDetails(el.props?.children)
  }
  return null
}

async function cardOf(headers: Record<string, string>, bookingId: string, token: string): Promise<{ payScope: string | null | undefined; props: Record<string, unknown> } | null> {
  request.headers = new Headers({ host: 'localhost:3000', ...headers })
  const tree = await BookingPage({ params: Promise.resolve({ id: bookingId }), searchParams: Promise.resolve({ t: token }) })
  const details = findDetails(tree)
  if (!details) return null
  const [card] = findCards(await BookingDetails(details.props as never))
  return card ? { payScope: (card.props as { payScope?: string | null }).payScope, props: card.props as Record<string, unknown> } : null
}

describe('payScopeOf: a versioned, unambiguous, purpose-separated marker', () => {
  it('is 22 base64url characters encoding exactly 16 digest bytes, and deterministic', () => {
    const m = payScopeOf('aus_session', 'usr_1', 'bkg_1')
    expect(m).toMatch(SHAPE)
    expect(Buffer.from(m, 'base64url')).toHaveLength(16)
    expect(Buffer.from(m, 'base64url').toString('base64url')).toBe(m)
    expect(payScopeOf('aus_session', 'usr_1', 'bkg_1')).toBe(m)
  })

  it('differs by session, by actor and by booking, so a replacement session, another actor or another booking never share a marker', () => {
    const base = payScopeOf('aus_a', 'usr_1', 'bkg_1')
    expect(new Set([base, payScopeOf('aus_b', 'usr_1', 'bkg_1'), payScopeOf('aus_a', 'usr_2', 'bkg_1'), payScopeOf('aus_a', 'usr_1', 'bkg_2')]).size).toBe(4)
  })

  it('encodes its inputs unambiguously: moving a character across a field boundary changes the marker', () => {
    expect(payScopeOf('ab', 'c', 'd')).not.toBe(payScopeOf('a', 'bc', 'd'))
    expect(payScopeOf('a', 'bc', 'd')).not.toBe(payScopeOf('a', 'b', 'cd'))
    expect(payScopeOf('a:b', 'c', 'd')).not.toBe(payScopeOf('a', 'b:c', 'd'))
    expect(payScopeOf('a', '', 'bc')).not.toBe(payScopeOf('a', 'b', 'c'))
  })

  it('is purpose-separated from the chat boundary: the same session key never yields the same value in both features', () => {
    for (const key of ['aus_a', 'aus_b', 'aus_c']) expect(payScopeOf(key, 'usr_1', 'bkg_1')).not.toBe(chatBoundaryOf(key))
  })

  it('does not contain or reveal its inputs', () => {
    const m = payScopeOf('aus_secret_key', 'usr_secret_user', 'bkg_secret_booking')
    for (const part of ['aus_secret_key', 'usr_secret_user', 'bkg_secret_booking', 'secret']) expect(m).not.toContain(part)
  })
})

describe('nobody is asked for money before they have the spot', () => {
  const pageOf = async (cookie: string, bookingId: string, token: string) => {
    request.headers = new Headers({ host: 'localhost:3000', cookie })
    const tree = await BookingPage({ params: Promise.resolve({ id: bookingId }), searchParams: Promise.resolve({ t: token }) })
    return await BookingDetails(findDetails(tree)!.props as never)
  }
  const actionsOf = (node: unknown): Record<string, unknown> | null => {
    if (Array.isArray(node)) return node.map(actionsOf).find(Boolean) ?? null
    if (!node || typeof node !== 'object' || !('props' in node)) return null
    const el = node as Node
    return el.type === BookingActions ? el.props as Record<string, unknown> : actionsOf(el.props?.children)
  }

  it.each(['offered', 'invited'])('a place that is only %s has no way to pay on its page, and once it is taken it has', async (status) => {
    const w = await directBooking()
    const s = await webSession(w.player.userId)
    await db.query(`UPDATE bookings SET status = $2, payment_status = 'none', pay_method = NULL, offer_expires_at = now() + interval '1 day' WHERE id = $1`, [w.bookingId, status])
    const before = await pageOf(s.cookie, w.bookingId, w.token)
    expect(findCards(before)).toEqual([])
    expect(actionsOf(before)).toMatchObject({ status, hasPayTarget: false, payByCard: null })
    expect(JSON.stringify(before)).not.toContain('left to pay')
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due', pay_method = 'venmo', offer_expires_at = NULL WHERE id = $1`, [w.bookingId])
    const after = await pageOf(s.cookie, w.bookingId, w.token)
    expect(findCards(after)).toHaveLength(1)
    expect(actionsOf(after)).toMatchObject({ status: 'confirmed', hasPayTarget: true })
  })
})

describe('the booking page derives the marker from the same verified web auth resolution', () => {
  it('gives the card a marker bound to the web session, the actor and the authorized booking', async () => {
    const w = await directBooking()
    const s = await webSession(w.player.userId)
    const card = await cardOf({ cookie: s.cookie }, w.bookingId, w.token)
    expect(card).not.toBeNull()
    expect(card!.payScope).toBe(payScopeOf(s.key, w.player.userId, w.bookingId))
    expect(card!.payScope).toMatch(SHAPE)
  })

  it('the same session gives the same marker on every render, including after its expiry is extended in place', async () => {
    const w = await directBooking()
    const s = await webSession(w.player.userId)
    const first = (await cardOf({ cookie: s.cookie }, w.bookingId, w.token))!.payScope
    await db.query(`UPDATE auth_sessions SET access_expires_at = access_expires_at + interval '1 day', last_used_at = now() WHERE id = $1`, [s.key])
    const second = (await cardOf({ cookie: s.cookie }, w.bookingId, w.token))!.payScope
    expect(second).toBe(first)
  })

  it('a replacement session for the SAME account on the SAME booking with identical page data gets a different marker', async () => {
    const w = await directBooking()
    const first = await webSession(w.player.userId)
    const replacement = await webSession(w.player.userId)
    expect(replacement.key).not.toBe(first.key)
    const a = (await cardOf({ cookie: first.cookie }, w.bookingId, w.token))!
    const b = (await cardOf({ cookie: replacement.cookie }, w.bookingId, w.token))!
    const strip = (p: Record<string, unknown>) => JSON.stringify({ ...p, payScope: null })
    expect(strip(a.props)).toBe(strip(b.props))
    expect(a.payScope).not.toBe(b.payScope)
  })

  it('another actor never gets a card for this booking at all, so there is no marker to reuse', async () => {
    const w = await directBooking()
    const other = await makeUser('Someone Else')
    const s = await webSession(other.userId)
    expect(await cardOf({ cookie: s.cookie }, w.bookingId, w.token)).toBeNull()
  })

  it('another booking for the same session gets another marker, and another account with its own booking gets another again', async () => {
    const w = await directBooking()
    const second = await directBooking(w.player, 'Second lesson', '19:00')
    const s = await webSession(w.player.userId)
    const first = (await cardOf({ cookie: s.cookie }, w.bookingId, w.token))!.payScope
    const next = (await cardOf({ cookie: s.cookie }, second.bookingId, second.token))!.payScope
    expect(first).not.toBe(next)
    const stranger = await directBooking()
    const t = await webSession(stranger.player.userId)
    const theirs = (await cardOf({ cookie: t.cookie }, stranger.bookingId, stranger.token))!.payScope
    expect([first, next, theirs].every((m) => typeof m === 'string' && SHAPE.test(m))).toBe(true)
    expect(new Set([first, next, theirs]).size).toBe(3)
  })

  it('an app-kind bearer session gets NO marker (null), so the card keeps the toast path', async () => {
    const w = await directBooking()
    const a = await appSession(w.player.userId)
    const card = await cardOf({ authorization: a.bearer }, w.bookingId, w.token)
    expect(card).not.toBeNull()
    expect(card!.payScope).toBeNull()
  })

  it('a signed-out visitor holding the link still hits the existing sign-in redirect: no token-only or anonymous path', async () => {
    const w = await directBooking()
    request.headers = new Headers({ host: 'localhost:3000' })
    await expect(BookingPage({ params: Promise.resolve({ id: w.bookingId }), searchParams: Promise.resolve({ t: w.token }) })).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') })
  })

  it('the card props carry only the opaque marker: no session id, user id, cookie or bearer token appears next to it', async () => {
    const w = await directBooking()
    const s = await webSession(w.player.userId)
    const card = (await cardOf({ cookie: s.cookie }, w.bookingId, w.token))!
    const serialized = JSON.stringify(card.props)
    for (const secret of [s.key, s.userId, s.token, s.cookie]) expect(serialized).not.toContain(secret)
    expect(serialized).toContain(card.payScope!)
  })
})

describe('source pins: server-only derivation, never accepted back, never a URL or attribute', () => {
  it('the marker is derived only in the booking page and its module, and no route, command or schema accepts it', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n)) files.push(p)
      }
    }
    walk('src')
    const users = (needle: RegExp) => files.filter((f) => needle.test(readFileSync(f, 'utf8'))).sort()
    expect(users(/payScopeOf/)).toEqual(['src/app/(public)/b/[id]/booking-details.tsx', 'src/server/auth/pay-scope.ts', 'src/web/boundaries.ts'])
    expect(users(/pay-scope/).filter((f) => f.startsWith('src/server') || f.startsWith('src/app/api'))).toEqual(['src/server/auth/pay-scope.ts'])
    expect(users(/payScope/)).toEqual(['src/app/(public)/b/[id]/booking-details.tsx', 'src/components/how-to-pay.tsx', 'src/server/auth/pay-scope.ts', 'src/web/boundaries.ts'])
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(page).toContain("auth?.kind === 'web' ? payScopeOf(auth.authSessionKey, auth.actor.userId, booking.id) : null")
    expect(page).not.toMatch(/href=\{[^}]*payScope|data-[a-z-]*=\{payScope|searchParams.*payScope/)
  })

  it('the pay-card purpose label is distinct from, and not a prefix of, every other LINK_SECRET HMAC input in the source', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const uses: { file: string; arg: string }[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n)) {
          for (const m of readFileSync(p, 'utf8').matchAll(/secret\('LINK_SECRET'\)\)\.update\((.*?)\)\.digest/g)) uses.push({ file: p, arg: m[1] })
        }
      }
    }
    walk('src')
    expect(uses.map((u) => u.file).sort()).toEqual([
      'src/server/auth/calendar-scope.ts', 'src/server/auth/chat-boundary.ts', 'src/server/auth/find-boundary.ts', 'src/server/auth/pay-scope.ts',
      'src/server/modules/bookings/links.ts', 'src/server/modules/events/links.ts', 'src/server/modules/messaging/adult-group-ref.ts', 'src/server/modules/messaging/mentions.ts',
      'src/web/boundaries.ts', 'src/web/boundaries.ts', 'src/web/boundaries.ts', 'src/web/boundaries.ts', 'src/web/links.ts', 'src/web/links.ts',
    ])
    const pay = JSON.stringify(['pay-card', 1, 'k', 'u', 'b'])
    const calendar = JSON.stringify(['calendar-scope', 1, 'k', 'u', []])
    const inputs = ['booking:X', 'registration:X', 'chat-session:v1:X', 'chat-mention:v1:X', 'adult-group-member:v1:X', pay, calendar, 'find-session:v1:X']
    for (const a of inputs) for (const b of inputs) if (a !== b) {
      expect(a.startsWith(b.slice(0, Math.min(b.length, 8)))).toBe(false)
    }
    expect(uses.find((u) => u.file.endsWith('pay-scope.ts'))!.arg).toContain("'pay-card'")
    expect(pay.startsWith('["pay-card",1,')).toBe(true)
    expect(uses.find((u) => u.file.endsWith('calendar-scope.ts'))!.arg).toContain("'calendar-scope'")
    expect(uses.find((u) => u.file.endsWith('mentions.ts'))!.arg).toContain('chat-mention:v1:')
  })

  it('in-place rotation: rotateSession updates the same row, so the stable internal id is unchanged by renewal', async () => {
    const { readFileSync } = await import('fs')
    const src = readFileSync('src/server/auth/sessions.ts', 'utf8')
    const rotate = src.slice(src.indexOf('export async function rotateSession'), src.indexOf('export async function takePasswordReset'))
    expect(rotate).toMatch(/UPDATE auth_sessions SET access_hash/)
    expect(rotate).not.toMatch(/INSERT INTO auth_sessions/)
  })
})
