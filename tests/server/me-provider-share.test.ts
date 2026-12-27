import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { copyShareLink, SHARE_PAGE_COPY } from '@/lib/client/share-link'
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
const { default: SharePage } = await import('@/app/(app)/me/share/page')
const { ShareCard } = await import('@/app/(app)/me/share/share-card')

beforeEach(resetDb)

async function page(userId: string): Promise<ReactElement> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (await MePage()) as ReactElement
}

const html = async (userId: string) => renderToStaticMarkup(await page(userId))

describe('Me: Edit profile and Share buttons', () => {
  it('every role gets the two buttons, and no QR trigger or linked name', async () => {
    const coach = await makeProvider('Alex Rivera')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    for (const user of [coach, hitter, maya, dave]) {
      const m = await html(user.userId)
      expect(m, user.userId).toContain('data-log="me.editProfile"')
      expect(m, user.userId).toContain('href="/settings/profile?from=me"')
      expect(m, user.userId).toContain('>Edit profile<')
      expect(m, user.userId).toContain('data-log="me.share"')
      expect(m, user.userId).toContain('href="/me/share"')
      expect(m, user.userId).toContain('>Share<')
      expect(m, user.userId).not.toContain('Share my QR')
      expect(m, user.userId).not.toContain('Share my page')
      expect(m, user.userId).not.toContain('data-log="me.publicPage"')
      expect(m, user.userId).not.toContain('data-log="me.myPage"')
      expect(m, user.userId).not.toContain('href="/me/public"')
      expect(m, user.userId).not.toContain('href="/me/my-page"')
      expect(m, user.userId).not.toContain('role="dialog"')
    }
  })

  it('the share page shows the card with QR and the four round buttons for coaches and hitters', async () => {
    const coach = await makeProvider('Alex Rivera')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const user of [coach, hitter]) {
      const s = await createSession(db, user.userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      const body = renderToStaticMarkup((await SharePage()) as ReactElement)
      expect(body, user.userId).toContain('data-log="share.qr"')
      expect(body, user.userId).toContain('role="img"')
      expect(body, user.userId).toContain('Scan to follow me')
      for (const label of ['>Send by text<', '>Copy link<', '>Save picture<', '>Scan a code<']) expect(body, label).toContain(label)
      for (const label of ['Send by text', 'Copy link', 'Save picture', 'Scan a code']) expect(body, label).toContain(`aria-label="${label}"`)
      expect(body, user.userId).toContain('data-log="share.copy"')
      expect(body, user.userId).toContain('data-log="share.textInvite"')
      expect(body, user.userId).toContain('data-log="share.save"')
      expect(body, user.userId).toContain('data-log="share.scan"')
    }
  })

  it('players and parents open their page with their own name, and nothing about coaching', async () => {
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    for (const [user, name] of [[maya, 'Maya Chen'], [dave, 'Dave Kim']] as const) {
      const s = await createSession(db, user.userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      const html = renderToStaticMarkup((await SharePage()) as ReactElement)
      expect(html).toContain(name)
      expect(html).toContain('<svg')
      expect(html).not.toContain('Coach')
    }
  })

  it('lists texts that have not joined yet with Resend and Remove', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO share_texts (id, user_id, phone, texted, sent_at) VALUES ('stx_test0000000001', $1, '+14155550199', 1, now())`, [coach.userId])
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const body = renderToStaticMarkup((await SharePage()) as ReactElement)
    expect(body).toContain('Not joined yet')
    expect(body).not.toContain('Not joined yet ·')
    expect(body).toContain('555-0199')
    expect(body).toContain('Invited today')
    expect(body).toContain('>Resend<')
    expect(body).toContain('>Remove<')
    expect(body).toContain('data-log="share.resend"')
    expect(body).toContain('data-log="share.remove"')
    expect(body).not.toMatch(/<li[ >]((?!<\/?li[ >])[^])*<li[ >]/)
  })

  it('imported rows show the name, Not sent yet, Send and Remove', async () => {
    const { SharePendingRow } = await import('@/app/(app)/me/share/share-pending')
    const body = renderToStaticMarkup(createElement(SharePendingRow, { inviteId: 'ci_123', name: 'Lena Park', address: '(510) 555-0101', when: 'Not sent yet', sent: false, canSend: true }))
    expect(body).toContain('Lena Park')
    expect(body).toContain('(510) 555-0101')
    expect(body).toContain('>Not sent yet<')
    expect(body).not.toContain('· Not sent yet')
    expect(body).not.toContain('truncate')
    expect(body).toContain('>Send<')
    expect(body).toContain('data-log="share.resend"')
    expect(body).toContain('data-log="share.remove"')
    const sent = renderToStaticMarkup(createElement(SharePendingRow, { inviteId: 'ci_124', name: 'Lena Park', address: '(510) 555-0101', when: 'Invited today', sent: true, canSend: true }))
    expect(sent).toContain('>Resend<')
    expect(sent).not.toContain('>Send<')
    for (const markup of [body, sent]) {
      for (const log of ['share.resend', 'share.remove']) {
        const button = new RegExp(`<button[^>]*data-log="${log}"[^>]*>`).exec(markup)?.[0] ?? ''
        expect(button, log).toContain('after:-inset-y-[4px]')
      }
    }
  })

  it('lists an imported contact with name and Send on the page', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO client_invites (id, provider_id, name, phone, status) VALUES ('ci_test000000001', $1, 'Lena Park', '+15105550101', 'pending')`, [coach.providerId])
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const body = renderToStaticMarkup((await SharePage()) as ReactElement)
    expect(body).toContain('Lena Park')
    expect(body).toContain('Not sent yet')
    expect(body).toContain('>Send<')
  })

  it('lists an imported contact with only an email and no Send', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO client_invites (id, provider_id, name, email, phone, status) VALUES ('ci_test000000002', $1, 'Tom Lee', 'tom@example.com', NULL, 'pending')`, [coach.providerId])
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const body = renderToStaticMarkup((await SharePage()) as ReactElement)
    expect(body).toContain('Tom Lee')
    expect(body).toContain('tom@example.com')
    expect(body).toContain('>Not sent yet<')
    expect(body).not.toContain('· Not sent yet')
    expect(body).not.toContain('data-log="share.resend"')
    expect(body).toContain('data-log="share.remove"')
  })

  it('the card shows the name, handle and profile line, and skips the QR when there is none', async () => {
    const body = renderToStaticMarkup(createElement(ShareCard, { name: 'Maya Chen', username: 'mayachen', line: 'Player · Fremont', photoUrl: null, qr: null }))
    expect(body).not.toContain('role="img"')
    expect(body).toContain('Maya Chen')
    expect(body).toContain('@mayachen')
    expect(body).toContain('Player · Fremont')
  })
})

describe('copyShareLink', () => {
  it('copies the exact URL once and reports copied', async () => {
    const writeText = vi.fn(async () => undefined)
    const select = vi.fn()
    expect(await copyShareLink('https://x.test/p/a', { writeText }, select)).toBe('copied')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('https://x.test/p/a')
    expect(select).not.toHaveBeenCalled()
  })

  it('selects the field when the clipboard rejects or is missing', async () => {
    const select = vi.fn()
    expect(await copyShareLink('u', { writeText: async () => { throw new Error('denied') } }, select)).toBe('selected')
    expect(await copyShareLink('u', undefined, select)).toBe('selected')
    expect(select).toHaveBeenCalledTimes(2)
  })

  it('keeps the exact tour strings', () => {
    expect(SHARE_PAGE_COPY.title).toBe('Share')
    expect(SHARE_PAGE_COPY.copied).toBe('Link copied.')
    expect(SHARE_PAGE_COPY.selected).toBe('Link selected. Copy it from the field.')
  })
})
