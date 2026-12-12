import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createSession } from '@/server/auth/sessions'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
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
  usePathname: () => '/messages',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))

const { default: NewGroupPage } = await import('@/app/(app)/messages/new-group/page')
const { default: ChatPage } = await import('@/app/(app)/messages/page')
const { NewMenu } = await import('@/components/chat/new-menu')

beforeEach(resetDb)
afterEach(() => { delete process.env.ADULT_GROUPS_ENABLED })

async function signIn(userId: string) {
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, userId, 'web')).token}` })
}
async function expand(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(expand))
  if (!isValidElement(node)) return node
  const element = node as ReactElement<{ children?: ReactNode }>
  if (typeof element.type === 'function') {
    if (element.type.constructor.name !== 'AsyncFunction') return element
    return expand(await (element.type as (props: unknown) => Promise<ReactNode>)(element.props))
  }
  if (element.props?.children === undefined) return element
  return { ...element, props: { ...element.props, children: await expand(element.props.children) } } as ReactElement
}
const html = async (node: unknown) => renderToStaticMarkup((await expand((await node) as ReactNode)) as ReactElement)

describe('New group with the switch off', () => {
  it('shows only New message in the Chat + menu and answers the route with a 404', async () => {
    process.env.ADULT_GROUPS_ENABLED = '0'
    const user = await makeUser('Maya Chen')
    await signIn(user.userId)
    const chat = await html(ChatPage({ searchParams: Promise.resolve({}) } as never))
    expect(chat).toContain('href="/messages/new"')
    expect(chat).toContain('>New message<')
    expect(chat).not.toContain('New group')
    expect(chat).not.toContain('/messages/new-group')
    await expect(NewGroupPage()).rejects.toMatchObject({ message: 'NEXT_NOT_FOUND' })
  })
})

describe('New group with the switch on', () => {
  it('adds New group as a peer entry next to an unchanged New message', async () => {
    process.env.ADULT_GROUPS_ENABLED = '1'
    const user = await makeUser('Maya Chen')
    await signIn(user.userId)
    const chat = await html(ChatPage({ searchParams: Promise.resolve({}) } as never))
    expect(chat.match(/href="\/messages\/new"/g)).toHaveLength(1)
    expect(chat.match(/href="\/messages\/new-group"/g)).toHaveLength(1)
    expect(chat.indexOf('>New message<')).toBeLessThan(chat.indexOf('>New group<'))
    const menu = renderToStaticMarkup(createElement(NewMenu, { groups: true }))
    expect(menu).toContain('href="/messages/new"')
    expect(menu).toContain('href="/messages/new-group"')
    expect(renderToStaticMarkup(createElement(NewMenu, {}))).not.toContain('new-group')
  })

  it('serves the route to any onboarded account as the loading picker, with no user id in the page', async () => {
    process.env.ADULT_GROUPS_ENABLED = 'true'
    const user = await makeUser('Maya Chen')
    await signIn(user.userId)
    const m = await html(NewGroupPage())
    expect(m).toContain('Your connections')
    expect(m).toContain('Loading my connections…')
    expect(m).toContain('>Cancel<')
    expect(m).not.toContain(user.userId)
  })

  it('carries a serializable server-rendered boundary that follows the cookie session and none without one', async () => {
    process.env.ADULT_GROUPS_ENABLED = '1'
    const user = await makeUser('Maya Chen')
    await signIn(user.userId)
    const first = (await NewGroupPage()) as ReactElement<{ viewer: string; boundary: string | null }>
    const auth = await resolveAuth()
    expect(auth?.kind).toBe('web')
    expect(first.props.boundary).toBe(chatBoundaryOf(auth!.authSessionKey))
    expect(first.props.boundary).toHaveLength(22)
    expect(first.props.viewer).toBe(user.userId)
    await signIn(user.userId)
    const second = (await NewGroupPage()) as ReactElement<{ boundary: string | null }>
    expect(second.props.boundary).not.toBe(first.props.boundary)
    expect(JSON.parse(JSON.stringify(first.props))).toEqual(first.props)
  })
})
