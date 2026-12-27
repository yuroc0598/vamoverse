import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { ADULT_GROUP_COPY as A, CHAT_LABELS } from '@/lib/format'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')

beforeEach(async () => {
  await resetDb()
  process.env.ADULT_GROUPS_ENABLED = '1'
})
afterEach(() => { delete process.env.ADULT_GROUPS_ENABLED })

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

async function world() {
  const admin = await makeUser('Alex Rivera')
  const [maya, noah, extra] = [await makeUser('Maya Chen'), await makeUser('Noah Park'), await makeUser('Eli Stone')]
  for (const p of [maya, noah, extra]) await connect(admin, p)
  const made = await as(admin)('messages.newGroup', { requestId: 'req-details-real-0001', name: 'Saturday crew', userIds: [maya.userId, noah.userId] } as never)
  return { admin, maya, noah, extra, threadId: made.threadId }
}

async function render(userId: string, page: unknown, id: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup(((await (page as (p: never) => Promise<unknown>)({ params: Promise.resolve({ id }) } as never)) as ReactElement))
}
const info = (who: Actor, id: string) => render(who.userId, InfoPage, id)
const settings = (who: Actor, id: string) => render(who.userId, SettingsPage, id)
const occurrences = (text: string, needle: string) => text.split(needle).length - 1

describe('the real server wire the pages read', () => {
  it('marks the viewer admin only for the current owner, and members carry an opaque ref and admin but no user id', async () => {
    const w = await world()
    expect((await as(w.admin)('messages.read', { threadId: w.threadId })).thread).toMatchObject({ kind: 'adult_group', admin: true, coach: false })
    for (const who of [w.maya, w.noah]) expect((await as(who)('messages.read', { threadId: w.threadId })).thread.admin).toBeUndefined()
    const seen = await as(w.maya)('messages.members', { threadId: w.threadId })
    expect(seen.members).toHaveLength(3)
    expect(seen.members.filter((m) => m.admin)).toHaveLength(1)
    for (const m of seen.members) {
      expect(typeof m.ref).toBe('string')
      expect(m.coach).toBe(false)
      expect(JSON.stringify(m)).not.toMatch(/usr_|userId/)
    }
    await expect(as(w.maya)('messages.groupDetails', { threadId: w.threadId })).rejects.toBeTruthy()
  })
})

describe('Details and Settings on the real server', () => {
  it('Details shows exactly one Admin marker for every member, an id only in the link of a photo shown by name, and Rename for the admin only', async () => {
    const w = await world()
    const linked = (view: string) => [...view.matchAll(/href="\/players\/(usr_[0-9a-f]{32})\?from=/g)].map((m) => m[1])
    const bare = (view: string) => view.replace(/href="\/players\/usr_[0-9a-f]{32}\?from=[^"]*"/g, '')
    const all = [w.admin, w.maya, w.noah, w.extra]
    const adminView = await info(w.admin, w.threadId)
    expect(occurrences(adminView, ` · ${A.admin}<`)).toBe(1)
    expect(adminView).toContain(`>${A.rename}<`)
    expect(linked(adminView).sort()).toEqual([w.maya.userId, w.noah.userId].sort())
    for (const { userId } of all) expect(bare(adminView)).not.toContain(userId)
    const memberView = await info(w.maya, w.threadId)
    expect(occurrences(memberView, ` · ${A.admin}<`)).toBe(1)
    expect(memberView).not.toContain(`>${A.rename}<`)
    expect(memberView).not.toContain('>Announcements<')
    expect(linked(memberView)).toEqual([w.admin.userId])
    expect(memberView).toContain('Alex Rivera')
    expect(memberView).not.toContain('Noah Park')
    for (const { userId } of all) expect(bare(memberView)).not.toContain(userId)
  })

  it('Settings gives a member the existing controls and Leave, and the admin posting, Remove for the others, and Leave', async () => {
    const w = await world()
    const member = await settings(w.maya, w.threadId)
    expect(member).toContain(CHAT_LABELS.showName)
    expect(member).toContain(`>${A.leaveGroup}<`)
    for (const hidden of [A.posting, `>${A.removeMember}<`, `>${A.addPeople}<`]) expect(member).not.toContain(hidden)
    const admin = await settings(w.admin, w.threadId)
    expect(admin).toContain(A.posting)
    expect(admin).toMatch(/role="radio" aria-checked="true"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Everyone</)
    expect(occurrences(admin, `>${A.removeMember}<`)).toBe(2)
    expect(admin).toContain(`>${A.leaveGroup}<`)
    expect(admin).toContain(`>${A.addPeople}<`)
  })

  it('with admissions switched off the server refuses only Add, and every existing group control keeps working', async () => {
    const w = await world()
    process.env.ADULT_GROUPS_ENABLED = '0'
    const settingsOff = await settings(w.admin, w.threadId)
    expect(settingsOff).toContain(`>${A.addPeople}<`)
    expect(settingsOff).toContain(A.posting)
    expect(occurrences(settingsOff, `>${A.removeMember}<`)).toBe(2)
    expect(settingsOff).toContain(`>${A.leaveGroup}<`)
    expect(await info(w.admin, w.threadId)).toContain(`>${A.rename}<`)
    await expect(as(w.admin)('messages.newGroupPeople', {})).rejects.toMatchObject({ status: 403, details: { reason: 'adult_groups_unavailable' } })
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: w.threadId, userIds: [w.extra.userId] } as never)).rejects.toMatchObject({ status: 403, details: { reason: 'adult_groups_unavailable' } })
    expect(await as(w.admin)('messages.renameGroup', { threadId: w.threadId, name: 'Still works' } as never)).toMatchObject({ title: 'Still works' })
    await as(w.admin)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    expect(await as(w.maya)('messages.leave', { threadId: w.threadId })).toMatchObject({ left: true })
    expect((await as(w.admin)('messages.members', { threadId: w.threadId })).members).toHaveLength(2)
  })

  it('the admin writes through the real commands show up on the next read: rename, posting mode and remove by opaque ref', async () => {
    const w = await world()
    expect(await as(w.admin)('messages.renameGroup', { threadId: w.threadId, name: '  Sunday crew ' } as never)).toMatchObject({ title: 'Sunday crew' })
    expect(await info(w.maya, w.threadId)).toContain('Sunday crew')
    await as(w.admin)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    expect(await settings(w.admin, w.threadId)).toMatch(/role="radio" aria-checked="true"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Only me</)
    expect((await as(w.maya)('messages.read', { threadId: w.threadId })).thread.cantSend).toBe(A.cantSend)
    const ref = (await as(w.admin)('messages.members', { threadId: w.threadId })).members.find((m) => !m.me)!.ref!
    expect(await as(w.admin)('messages.removeGroupMember', { threadId: w.threadId, memberRef: ref } as never)).toBeTruthy()
    const left = (await as(w.admin)('messages.members', { threadId: w.threadId })).members
    expect(left).toHaveLength(2)
    expect(occurrences(await settings(w.admin, w.threadId), `>${A.removeMember}<`)).toBe(1)
  })

  it('a member who is not the admin cannot use the admin writes, and gets the admin controls on no page', async () => {
    const w = await world()
    await expect(as(w.maya)('messages.renameGroup', { threadId: w.threadId, name: 'Mine now' } as never)).rejects.toMatchObject({ status: 403 })
    await expect(as(w.maya)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })).rejects.toMatchObject({ status: 403 })
    const ref = (await as(w.maya)('messages.members', { threadId: w.threadId })).members.find((m) => !m.me)!.ref!
    await expect(as(w.maya)('messages.removeGroupMember', { threadId: w.threadId, memberRef: ref } as never)).rejects.toMatchObject({ status: 403 })
    await expect(as(w.maya)('messages.addGroupMembers', { threadId: w.threadId, userIds: [w.extra.userId] } as never)).rejects.toMatchObject({ status: 403 })
  })

  it('Add returns only the aggregate and an ineligible person is a generic 404 for the whole request', async () => {
    const w = await world()
    const stranger = await makeUser('Stranger Danger')
    const added = await as(w.admin)('messages.addGroupMembers', { threadId: w.threadId, userIds: [w.extra.userId, w.maya.userId] } as never)
    expect(added).toEqual({ memberCount: 4 })
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: w.threadId, userIds: [stranger.userId] } as never)).rejects.toMatchObject({ status: 404 })
    expect((await as(w.admin)('messages.members', { threadId: w.threadId })).members).toHaveLength(4)
  })

  it('Leave: an ordinary member loses the pages, and when the admin leaves the longest-standing member becomes admin with the controls', async () => {
    const w = await world()
    expect(await as(w.maya)('messages.leave', { threadId: w.threadId })).toMatchObject({ left: true })
    await expect(info(w.maya, w.threadId)).rejects.toBeTruthy()
    await expect(settings(w.maya, w.threadId)).rejects.toBeTruthy()
    expect(await as(w.admin)('messages.leave', { threadId: w.threadId })).toMatchObject({ left: true })
    await expect(info(w.admin, w.threadId)).rejects.toBeTruthy()
    const next = await info(w.noah, w.threadId)
    expect(occurrences(next, ` · ${A.admin}<`)).toBe(1)
    expect(next).toContain(`>${A.rename}<`)
    expect(await settings(w.noah, w.threadId)).toContain(A.posting)
  })
})
