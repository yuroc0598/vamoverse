import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: MePage } = await import('@/app/(app)/me/page')

beforeEach(resetDb)

async function html(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await MePage()) as ReactElement)
}

describe('Me: r4 light profile band and flat groups', () => {
  it('a larger rounded-square portrait in a white profile band, a heavier name, the same camera and edit controls', async () => {
    const coach = await makeProvider('Alex Rivera')
    const m = await html(coach.userId)
    expect(m).toContain('min-h-[112px]')
    expect(m).toContain('width:72px;height:72px;border-radius:12px')
    expect(m).toContain('font-[740]')
    expect(m).toContain('Alex Rivera')
    expect(m).toMatch(/aria-label="[^"]+"[^>]*data-log="me\.photo"|data-log="me\.photo"/)
    expect(m).toContain('data-log="me.editName"')
  })

  it('groups are flat white blocks with hairline dividers, rows are 53px with a heavier title, and no decorative chevron remains', async () => {
    const coach = await makeProvider('Alex Rivera')
    const m = await html(coach.userId)
    expect(m).toContain('divide-y border-y bg-white')
    expect(m).not.toContain('rounded-2xl')
    expect(m).toContain('min-h-[53px]')
    expect(m).toContain('text-[15px] font-[620]')
    expect(m).not.toContain('lucide-chevron-right')
    for (const href of ['/settings', '/money']) expect(m).toContain(`href="${href}"`)
    expect(m).toContain('>Settings<')
  })

  it('kid rows keep their identity and show rounded-square portraits; no icon is invented on any other row', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const m = await html(dave.userId)
    expect(m).toContain('Noah Kim')
    expect(m).toContain('width:44px;height:44px;border-radius:7px')
    expect(m).not.toMatch(/<(span|img)[^>]*rounded-full[^>]*style="width:(44|72)px/)
    expect((m.match(/<svg/g) ?? []).length).toBeLessThanOrEqual(3)
  })

  it('the other Avatar and PhotoButton users keep their round default', async () => {
    const { readFileSync } = await import('fs')
    const settings = readFileSync('src/app/(app)/settings/family/page.tsx', 'utf8')
    expect(settings).not.toContain('shape="square"')
    const photo = readFileSync('src/components/photo-sheet.tsx', 'utf8')
    expect(photo).toContain("shape = 'round'")
  })
})
