import { beforeEach, expect, it, vi } from 'vitest'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { createBooking, listThreads, startThread, markThreadUnread } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import { webSession } from '../helpers/web'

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
  await as(player)(createBooking, { body: { sessionId } })
  const { threadId } = await as(coach)(startThread, { body: { sessionId } })
  await db.query('DELETE FROM messages WHERE conversation_id = $1', [threadId])
  await as(player)(markThreadUnread, { path: { threadId: threadId }, body: { unread: true } })
  const unread = async () => (await as(player)(listThreads)).items.find((thread) => thread.id === threadId)!.unread
  expect(await unread()).toBe(1)
  const session = await webSession(player.userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${session.cookie}` })
  await ThreadPage({ params: Promise.resolve({ id: threadId }), searchParams: Promise.resolve({}) })
  expect(await unread()).toBe(0)
})
