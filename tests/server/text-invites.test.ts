import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { deliverInviteTexts } from '@/server/modules/notifications/dispatcher'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifyMobile } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)
const flushTexts = () => deliverInviteTexts(db, 500)
afterEach(() => vi.restoreAllMocks())

const JO = '+14155550142'
const number = (n: number) => `+1415555${String(1000 + n).padStart(4, '0')}`
const pending = async (coach: ProviderActor) => (await as(coach)('invites.page', {})).pending.map((p) => [p.name, p.phone])
const connectNotes = (userId: string) => db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'`, [userId])

describe('inviting by text from the Invite page', () => {
  it('texts the coach’s link, lists the number under Not joined yet, and joining with it connects', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    expect(await as(coach)('invites.text', { people: [{ name: 'Jo Park', phone: '(415) 555-0142' }] })).toEqual({ invited: 1, texted: 1, message: 'Invite sent by text.' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(1)
    await flushTexts()
    expect(sms.mock.calls[0][0]).toBe(JO)
    await flushTexts()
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
    await flushTexts()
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
    expect(await as(coach)('invites.text', { people: people(20) })).toEqual({ invited: 6, texted: 4, message: '4 sent by text. The rest are under Not joined yet; you can text them tomorrow.' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(10)
    expect(await pending(coach)).toHaveLength(12)
    await expect(as(coach)('invites.text', { people: Array.from({ length: 11 }, (_, i) => ({ name: `P${i}`, phone: number(40 + i) })) })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('invites.text', { people: [{ name: 'Jo', phone: '555-01' }] })).rejects.toMatchObject({ code: 'bad_request', message: 'Check the number for Jo.', details: { reason: 'invalid_phone', field: 'people.0.phone' } })
    await expect(as(await makeUser('Maya'))('invites.text', { people: [{ name: 'Jo', phone: JO }] })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('how invite texts go out', () => {
  it('queues the text so the request never waits on the SMS sender', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockImplementation(() => new Promise(() => {}))
    const coach = await makeProvider('Alex Rivera')
    const started = Date.now()
    expect(await as(coach)('invites.text', { people: [{ name: 'Jo Park', phone: JO }] })).toEqual({ invited: 1, texted: 1, message: 'Invite sent by text.' })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(sms).not.toHaveBeenCalled()
    expect(await db.query(`SELECT phone FROM invite_text_queue`)).toEqual([{ phone: JO }])
    sms.mockResolvedValue(true)
    expect(await flushTexts()).toBe(1)
    expect(sms).toHaveBeenCalledTimes(1)
    expect(await db.query(`SELECT 1 FROM invite_text_queue`)).toEqual([])
  })

  it('retries a text that errors, and frees the number for a later invite after the last try', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockRejectedValue(new Error('carrier down'))
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('invites.text', { people: [{ name: 'Jo Park', phone: JO }] })
    for (let i = 0; i < 5; i++) {
      await db.query(`UPDATE invite_text_queue SET next_attempt_at = now()`)
      await flushTexts()
    }
    expect(sms).toHaveBeenCalledTimes(5)
    expect(await db.query(`SELECT 1 FROM invite_text_queue`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM invite_texts`)).toEqual([])
  })

  it('never puts a link or other odd text from a name into the SMS', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const names = ['bit.ly/x9 Smith', 'Jo123', 'O’Brien-Lee Smith', 'Maximiliananananananana Long', 'https://evil.example']
    await as(coach)('invites.text', { people: names.map((name, i) => ({ name, phone: number(60 + i) })) })
    await flushTexts()
    const greetings = Object.fromEntries(sms.mock.calls.map(([phone, body]) => [phone, body.split(', it’s')[0]]))
    expect(names.map((_, i) => greetings[number(60 + i)])).toEqual(['Hi', 'Hi', 'Hi O’Brien-Lee', 'Hi Maximilianananananan', 'Hi'])
    for (const [, body] of sms.mock.calls) expect(body.match(/https?:\/\/|bit\.ly|evil/g)).toEqual(['http://'])
    await db.query(`UPDATE users SET display_name = 'Alex www.evil.com' WHERE id = $1`, [coach.userId])
    sms.mockClear()
    await as(coach)('invites.text', { people: [{ name: 'Jo Park', phone: JO }] })
    await flushTexts()
    expect(sms.mock.calls[0][1]).toMatch(/^Hi Jo, it’s Alex\. Join me on Vamoverse with this number: http:\/\/localhost:3000\/p\//)
  })
})

describe('a phone number with no name', () => {
  it('texts without a greeting name and lists the number under Not joined yet', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('invites.text', { people: [{ phone: '415-555-0142' }] })
    await flushTexts()
    expect(sms.mock.calls[0][1]).toMatch(/^Hi, it’s Alex Rivera\. Join me on Vamoverse/)
    expect(await pending(coach)).toEqual([['(415) 555-0142', JO]])
    await expect(as(coach)('invites.text', { people: [{ phone: '12' }] })).rejects.toMatchObject({ message: 'Check that number.' })
  })
})

describe('the coach’s daily invite texts', () => {
  it('counts what fit in the coach’s 10 a day the same way whoever the numbers belong to', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const run = async (mixed: boolean) => {
      await resetDb()
      const coach = await makeProvider('Alex Rivera')
      const people = Array.from({ length: 10 }, (_, i) => ({ name: `Person ${i}`, phone: number(i) }))
      if (mixed) {
        await verifyMobile(await makeUser('Maya Chen'), number(0))
        const dana = await verifyMobile(await makeUser('Dana Cruz'), number(1))
        await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [dana.userId, coach.userId])
      }
      await as(coach)('invites.text', { people: [{ name: 'Maya', phone: number(0) }] })
      const first = await as(coach)('invites.text', { people: people.slice(1, 10) })
      const second = await as(coach)('invites.text', { people: [{ name: 'Late', phone: number(20) }, { name: 'Later', phone: number(21) }] })
      return [first, second]
    }
    const plain = await run(false)
    expect(plain).toEqual([
      { invited: 9, texted: 9, message: 'Invites sent by text.' },
      { invited: 2, texted: 0, message: 'You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow.' },
    ])
    expect(await run(true)).toEqual(plain)
  })
})

describe('re-inviting a number the next day', () => {
  it('gives the same texted and message for a plain, held, blocked or account number when the cap is nearly used', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const X = number(50)
    const run = async (kind: 'plain' | 'held' | 'blocked' | 'account') => {
      await resetDb()
      const coach = await makeProvider('Alex Rivera')
      if (kind === 'blocked' || kind === 'account') {
        const owner = await verifyMobile(await makeUser('Xena Owner'), X)
        if (kind === 'blocked') await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [owner.userId, coach.userId])
      }
      if (kind === 'held') await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 3)`, [`invite-text:number:${X}`])
      const day1 = await as(coach)('invites.text', { people: [{ name: 'Xena', phone: X }] })
      await db.query(`UPDATE rate_limits SET window_start = now() - interval '25 hours'`)
      await flushTexts()
      await as(coach)('invites.text', { people: Array.from({ length: 9 }, (_, i) => ({ name: `Person ${i}`, phone: number(i) })) })
      const again = await as(coach)('invites.text', { people: [{ name: 'Xena', phone: X }] })
      const capped = await as(coach)('invites.text', { people: [{ name: 'Xena', phone: X }] })
      return [day1, again, capped]
    }
    const plain = await run('plain')
    expect(plain).toEqual([
      { invited: 1, texted: 1, message: 'Invite sent by text.' },
      { invited: 1, texted: 1, message: 'Invite sent by text.' },
      { invited: 1, texted: 0, message: 'You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow.' },
    ])
    for (const kind of ['held', 'blocked', 'account'] as const) expect(await run(kind)).toEqual(plain)
  })
})
