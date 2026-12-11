import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function directPair() {
  const alex = await makeProvider('Alex Rivera')
  const maya = await makeUser('Maya Chen')
  const { requestId } = await as(maya)('connections.request', { userId: alex.userId, note: 'Hi' })
  await as(alex)('connections.accept', { requestId })
  const { threadId } = await as(maya)('messages.start', { providerId: alex.providerId }) as unknown as { threadId: string }
  return { alex, maya, threadId }
}

describe('mute toggle on-off-on', () => {
  it('1:1 writes muted=false on OFF and reads reflect each step', async () => {
    const { maya, threadId } = await directPair()
    const read = () => as(maya)('messages.read', { threadId }) as unknown as Promise<{ thread: { muted: boolean } }>
    expect((await as(maya)('messages.mute', { threadId, muted: true }) as unknown as { muted: boolean }).muted).toBe(true)
    expect((await read()).thread.muted).toBe(true)
    expect((await as(maya)('messages.mute', { threadId, muted: false }) as unknown as { muted: boolean }).muted).toBe(false)
    expect((await read()).thread.muted).toBe(false)
    const threads = await as(maya)('messages.threads', {}) as unknown as { id: string; muted: boolean }[]
    expect(threads.find((t) => t.id === threadId)?.muted).toBe(false)
    expect((await as(maya)('messages.mute', { threadId, muted: true }) as unknown as { muted: boolean }).muted).toBe(true)
    expect((await read()).thread.muted).toBe(true)
  })

  it('group writes show_name on-off-on and reads reflect each step', async () => {
    const alex = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    const { requestId } = await as(dave)('connections.request', { userId: alex.userId, note: 'Hi' })
    await as(alex)('connections.accept', { requestId })
    const group = await as(alex)('messages.newGroup', { requestId: 'req-smoke-01', name: 'G', userIds: [dave.userId] }) as unknown as { threadId: string }
    type Row = { me: boolean; shownAs: string; label: string }
    const daveAsSeenByAlex = async () => {
      const res = await as(alex)('messages.members', { threadId: group.threadId }) as unknown as { members: Row[] }
      return res.members.find((m) => !m.me)!
    }
    expect((await daveAsSeenByAlex()).shownAs).toBe('alias')
    expect((await as(dave)('messages.setShowName', { threadId: group.threadId, show: true }) as unknown as { show: boolean }).show).toBe(true)
    expect((await daveAsSeenByAlex()).shownAs).toBe('real')
    expect((await as(dave)('messages.setShowName', { threadId: group.threadId, show: false }) as unknown as { show: boolean }).show).toBe(false)
    expect((await daveAsSeenByAlex()).shownAs).toBe('alias')
    expect((await as(dave)('messages.setShowName', { threadId: group.threadId, show: true }) as unknown as { show: boolean }).show).toBe(true)
    expect((await daveAsSeenByAlex()).shownAs).toBe('real')
  })
})
