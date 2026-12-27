import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { findBoundaryOf, GUEST_FIND_BOUNDARY } from '@/server/auth/find-boundary'
import { createSession } from '@/server/auth/sessions'
import { resolveAuth } from '@/server/auth/session'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { todayCivil } from '@/lib/find-r4'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: FindPage } = await import('@/app/(public)/find/page')

beforeEach(resetDb)

type Props = { signedIn: boolean; boundary: string }

async function viewAs(userId: string | null, existing?: string): Promise<{ props: Props; token: string | null; sessionKey: string | null }> {
  let token: string | null = existing ?? null
  if (userId && !token) token = (await createSession(db, userId, 'web')).token
  request.headers = new Headers({ host: 'localhost:3000', ...(token ? { cookie: `${webCookieName()}=${token}` } : {}) })
  const props = ((await FindPage({ searchParams: Promise.resolve({}) })) as ReactElement<Props>).props
  const auth = token ? await resolveAuth() : null
  return { props, token, sessionKey: auth?.authSessionKey ?? null }
}

async function onboarded(name: string) {
  const user = await makeUser(name)
  return user.userId
}

describe('the Find page hands the client an opaque session boundary', () => {
  it('a guest gets the fixed guest boundary and signedIn false', async () => {
    const guest = await viewAs(null)
    expect(guest.props).toEqual({ signedIn: false, boundary: GUEST_FIND_BOUNDARY, today: todayCivil(), start: null })
  })

  it('a signed-in visitor gets a digest that is stable for one session and different for another session, even of the same person', async () => {
    const a = await onboarded('Dave Kim')
    const first = await viewAs(a)
    const again = await viewAs(a, first.token!)
    const second = await viewAs(a)
    expect(first.props.signedIn).toBe(true)
    expect(first.props.boundary).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(again.props.boundary).toBe(first.props.boundary)
    expect(second.props.boundary).not.toBe(first.props.boundary)
  })

  it('a different person never shares a boundary with the first, and a guest never shares one with anyone signed in', async () => {
    const dave = await viewAs(await onboarded('Dave Kim'))
    const ken = await viewAs(await onboarded('Ken Ito'))
    const guest = await viewAs(null)
    expect(new Set([dave.props.boundary, ken.props.boundary, guest.props.boundary]).size).toBe(3)
  })

  it('the digest is purpose-specific and never carries the cookie, the token or the session key', async () => {
    const v = await viewAs(await onboarded('Dave Kim'))
    expect(v.sessionKey).toBeTruthy()
    expect(v.props.boundary).toBe(findBoundaryOf(v.sessionKey!))
    expect(v.props.boundary).not.toBe(chatBoundaryOf(v.sessionKey!))
    const text = JSON.stringify(v.props)
    expect(text).not.toContain(v.token!)
    expect(text).not.toContain(v.sessionKey!)
    expect(findBoundaryOf('a')).not.toBe(findBoundaryOf('b'))
    expect(findBoundaryOf('a')).toBe(findBoundaryOf('a'))
  })

  it('an expired or garbage cookie is a guest, not a stale viewer', async () => {
    const v = await viewAs(null, 'not-a-real-token')
    expect(v.props).toEqual({ signedIn: false, boundary: GUEST_FIND_BOUNDARY, today: todayCivil(), start: null })
  })
})
