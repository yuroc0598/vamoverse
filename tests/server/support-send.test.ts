import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@/lib/logger'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import * as channels from '@/server/modules/notifications/channels'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

describe('support.send', () => {
  it('saves the signed-in account’s message trimmed, with its own account id, and returns only an id and time', async () => {
    const maya = await makeUser('Maya Chen')
    const sent = await as(maya)('support.send', { message: '  I can’t find my receipt.  ' })
    expect(Object.keys(sent).sort()).toEqual(['createdAt', 'id'])
    expect(await db.query(`SELECT id, user_id AS "userId", body, status FROM support_messages`)).toEqual([
      { id: sent.id, userId: maya.userId, body: 'I can’t find my receipt.', status: 'received' },
    ])
  })

  it('sends no email, text or push, and logs only metadata, never the words', async () => {
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    const info = vi.spyOn(logger, 'info')
    const maya = await makeUser('Maya Chen')
    const secret = 'my secret phrase about a payment'
    const { id } = await as(maya)('support.send', { message: secret })
    expect(email).not.toHaveBeenCalled()
    expect(sms).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(await db.query(`SELECT 1 FROM notifications`)).toEqual([])
    const logged = info.mock.calls.filter(([event]) => event === 'support.message_received')
    expect(logged).toEqual([['support.message_received', { id, userId: maya.userId, length: secret.length }]])
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret phrase')
  })

  it('refuses an empty, blank, over-long or unknown-field message and saves nothing', async () => {
    const maya = await makeUser('Maya Chen')
    for (const message of ['', '   ', 'x'.repeat(2001)]) await expect(as(maya)('support.send', { message }), message.slice(0, 5)).rejects.toThrow()
    await expect(as(maya)('support.send', { message: 'hi', userId: 'usr_other' } as never)).rejects.toThrow()
    expect(await db.query(`SELECT 1 FROM support_messages`)).toEqual([])
    await as(maya)('support.send', { message: 'x'.repeat(2000) })
    expect(await db.query(`SELECT 1 FROM support_messages`)).toHaveLength(1)
  })

  it('needs a signed-in account', async () => {
    await expect(as(null)('support.send', { message: 'hello' })).rejects.toThrow()
    expect(await db.query(`SELECT 1 FROM support_messages`)).toEqual([])
  })

  it('allows five messages an hour per account and then answers rate limited, per account', async () => {
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    for (let i = 0; i < 5; i++) await as(maya)('support.send', { message: `Message ${i}` })
    await expect(as(maya)('support.send', { message: 'Message 6' })).rejects.toMatchObject({ code: 'rate_limited' })
    await expect(as(dave)('support.send', { message: 'Hello' })).resolves.toHaveProperty('id')
    expect(await db.query(`SELECT 1 FROM support_messages WHERE user_id = $1`, [maya.userId])).toHaveLength(5)
  })

  it('goes away with the account row', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('support.send', { message: 'Please delete me' })
    await db.query(`DELETE FROM users WHERE id = $1`, [maya.userId])
    expect(await db.query(`SELECT 1 FROM support_messages`)).toEqual([])
  })

  it('is purged in the same transaction as an account deletion, which only soft-deletes the user, and leaves other accounts’ messages alone', async () => {
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    await as(maya)('support.send', { message: 'Maya’s first message' })
    await as(maya)('support.send', { message: 'Maya’s second message' })
    const kept = await as(dave)('support.send', { message: 'Dave’s message stays' })
    expect(await db.query(`SELECT 1 FROM support_messages WHERE user_id = $1`, [maya.userId])).toHaveLength(2)
    await as(maya)('account.delete', { confirm: 'DELETE' })
    expect(await db.query(`SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id = $1`, [maya.userId])).toEqual([{ gone: true }])
    expect(await db.query(`SELECT 1 FROM support_messages WHERE user_id = $1`, [maya.userId])).toEqual([])
    expect(await db.query(`SELECT id, user_id AS "userId", body FROM support_messages`)).toEqual([{ id: kept.id, userId: dave.userId, body: 'Dave’s message stays' }])
  })

  it('keeps the messages when the deletion is refused, because nothing else is removed either', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('support.send', { message: 'I still owe a payment' })
    await expect(as(maya)('account.delete', { confirm: 'DELETE' })).rejects.toThrow()
    expect(await db.query(`SELECT body FROM support_messages WHERE user_id = $1`, [maya.userId])).toEqual([{ body: 'I still owe a payment' }])
    expect(await db.query(`SELECT deleted_at FROM users WHERE id = $1`, [maya.userId])).toEqual([{ deleted_at: null }])
  })
})
