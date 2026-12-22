import { beforeEach, describe, expect, it } from 'vitest'
import { inviteTargets } from '@/server/chat-targets'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'

beforeEach(resetDb)

describe('chat-targets kind passthrough (Build 87 (4))', () => {
  it('labels group offerings with their calendar kind', async () => {
    const coach = await makeProvider('Coach Alex')
    await makeSeries(coach, { kind: 'group', title: 'Junior Dev' })
    const targets = await inviteTargets(coach)
    const row = targets.find((t) => t.title === 'Junior Dev')
    expect(row?.kind).toBe('group')
  })
})
