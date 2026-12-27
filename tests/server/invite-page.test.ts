import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'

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

const { default: InvitePage } = await import('@/app/(app)/invite/page')

beforeEach(resetDb)

async function html(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await InvitePage()) as ReactElement)
}

describe('Invite reads the same send state as Share', () => {
  it('shows Not sent yet with Send until the invite went out, then Invited with Resend', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO client_invites (id, provider_id, name, phone, status) VALUES ('inv0000000001', $1, 'Tom Lee', '+14155550142', 'pending')`, [coach.providerId])
    const fresh = await html(coach.userId)
    expect(fresh).toContain('Tom Lee')
    expect(fresh).toContain('Not sent yet')
    expect(fresh).toContain('>Send<')
    expect(fresh).not.toContain('>Resend<')
    await db.query(`UPDATE client_invites SET sent_at = now() WHERE id = 'inv0000000001'`)
    const sent = await html(coach.userId)
    expect(sent).toContain('Tom Lee')
    expect(sent).not.toContain('Not sent yet')
    expect(sent).toContain('>Resend<')
  })
})
