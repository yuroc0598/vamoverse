import { beforeEach, expect, it, vi } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))

const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')

beforeEach(resetDb)

it('an empty class chat that was marked unread is read once it is opened', async () => {
  const coach = await makeProvider('Alex Rivera')
  const player = await makeUser('Maya Chen')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4 })
  await as(player)('bookings.create', { sessionId })
  const [{ id: threadId }] = await as(player)('messages.threads', {})
  await db.query('DELETE FROM messages WHERE conversation_id = $1', [threadId])
  await as(player)('messages.markUnread', { threadId, unread: true })
  const unread = async () => (await as(player)('messages.threads', {}))[0].unread
  expect(await unread()).toBe(1)
  const session = await createSession(db, player.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${session.token}` })
  await ThreadPage({ params: Promise.resolve({ id: threadId }), searchParams: Promise.resolve({}) })
  expect(await unread()).toBe(0)
})
