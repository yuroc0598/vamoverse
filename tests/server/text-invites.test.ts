import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifyMobile } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const JO = '+14155550142'
const number = (n: number) => `+1415555${String(1000 + n).padStart(4, '0')}`
const pending = async (coach: ProviderActor) => (await as(coach)('invites.page', {})).pending.map((p) => [p.name, p.phone])
const connectNotes = (userId: string) => db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'`, [userId])

describe('inviting by text from the Invite page', () => {
  it('texts the coach’s link, lists the number under Not joined yet, and joining with it connects', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    expect(await as(coach)('invites.text', { people: [{ name: 'Jo Park', phone: '(415) 555-0142' }] })).toEqual({ invited: 1, message: 'Invite sent by text.' })
    expect(sms).toHaveBeenCalledTimes(1)
    expect(sms.mock.calls[0][0]).toBe(JO)
    expect(sms.mock.calls[0][1]).toMatch(/^Hi Jo, it’s Alex Rivera\. Join me on Vamoverse with this number: http.*\/p\/.*\?invite=/)
    expect(await pending(coach)).toEqual([['Jo Park', JO]])
    const jo = await verifyMobile(await makeUser('Jo Park'), JO)
    await as(jo)('clients.join', { code: await inviteCode(coach) })
    expect(await pending(coach)).toEqual([])
    expect(await db.query(`SELECT source FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)`, [jo.userId, coach.userId])).toEqual([{ source: 'invite' }])
  })

  it('answers the same for no account, an account, an account that blocked the coach, and a held-back text', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const maya = await verifyMobile(await makeUser('Maya Chen'), number(1))
    const dana = await verifyMobile(await makeUser('Dana Cruz'), number(2))
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [dana.userId, coach.userId])
    const answers = []
    for (const [name, phone] of [['Nobody', number(3)], ['Maya', number(1)], ['Dana', number(2)], ['Nobody', number(3)]]) {
      answers.push(await as(coach)('invites.text', { people: [{ name, phone }] }))
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
    expect(sms.mock.calls.map((c) => c[0])).toEqual([number(3)])
    expect(await connectNotes(maya.userId)).toEqual([{ title: 'Alex Rivera invited you to connect' }])
    expect(await connectNotes(dana.userId)).toEqual([])
    expect((await pending(coach)).map(([, phone]) => phone).sort()).toEqual([number(1), number(2), number(3)].sort())
    const page = JSON.stringify(await as(coach)('invites.page', {}))
    expect(page).not.toContain('Maya Chen')
    expect(page).not.toContain('Dana Cruz')
  })

  it('sends at most 10 invite texts a day per coach, takes up to 10 numbers at once, and refuses a bad number', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const people = (from: number) => Array.from({ length: 6 }, (_, i) => ({ name: `Person ${from + i}`, phone: number(from + i) }))
    await as(coach)('invites.text', { people: people(10) })
    expect(await as(coach)('invites.text', { people: people(20) })).toEqual({ invited: 6, message: 'Invites sent by text.' })
    expect(sms).toHaveBeenCalledTimes(10)
    expect(await pending(coach)).toHaveLength(12)
    await expect(as(coach)('invites.text', { people: Array.from({ length: 11 }, (_, i) => ({ name: `P${i}`, phone: number(40 + i) })) })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('invites.text', { people: [{ name: 'Jo', phone: '555-01' }] })).rejects.toMatchObject({ code: 'bad_request', message: 'Check the number for Jo.', details: { reason: 'invalid_phone', field: 'people.0.phone' } })
    await expect(as(await makeUser('Maya'))('invites.text', { people: [{ name: 'Jo', phone: JO }] })).rejects.toMatchObject({ code: 'forbidden' })
  })
})
