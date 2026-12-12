import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { tx } from '@/server/db'
import { businessNow } from '@/server/business-clock'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'
import { expireRegistrationHolds } from '@/server/modules/events/registrations'
import { todoCards } from '@/server/modules/calendar/todo-list'
import { resolveUpdateButtons } from '@/server/modules/messaging/messages'

beforeEach(resetDb)

async function coach() {
  const c = await makeProvider('Alex Rivera')
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  return c
}

async function juniorCamp(c: ProviderActor, capacity: number) {
  await verifySafety(c)
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  await as(c)('events.publish', { eventId: detail.event.id })
  const optionId = (await as(c)('events.get', { eventId: detail.event.id })).options[0].id
  return { eventId: detail.event.id as string, optionId: optionId as string }
}

async function junior(parentName: string, kidName: string) {
  const parent = await makeUser(parentName)
  const kid = await as(parent)('family.addJunior', {
    displayName: kidName, birthDate: `${new Date().getUTCFullYear() - 11}-04-01`,
    guardianConsent: true, level: { tier: 'green_ball' },
  })
  return { parent, kid: kid! }
}

async function connectTo(parent: Actor, c: ProviderActor) {
  const { requestId } = await as(parent)('connections.request', { userId: c.userId, note: 'Hi' })
  await as(c)('connections.accept', { requestId })
}

const regStatus = async (id: string) =>
  (await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [id]))[0].status

describe('camp invite (frame 257)', () => {
  it('coach invite holds a seat, posts a Camp invite update, and shows an open-only To-do card', async () => {
    const c = await coach()
    const { eventId, optionId } = await juniorCamp(c, 4)
    const { parent, kid } = await junior('Dave Rivera', 'Leo Kim')
    await connectTo(parent, c)

    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    const [reg] = await db.query<{ status: string; bookedBy: string; price: number; expires: Date }>(
      `SELECT status, booked_by_user_id AS "bookedBy", price_cents AS price, offer_expires_at AS expires FROM event_registrations WHERE id = $1`, [invite.registrationId])
    expect(reg).toMatchObject({ status: 'invited', bookedBy: parent.userId, price: 27000 })
    expect(new Date(reg.expires).getTime()).toBeGreaterThan(businessNow().getTime())
    const left = (await as(c)('events.get', { eventId })).options[0].seatsLeft as number
    expect(left).toBe(3)

    const lines = await db.query<{ body: string; title: string | null }>(
      `SELECT m.body, m.title FROM messages m WHERE m.update_kind = 'invite' AND m.subject_type = 'registration' AND m.subject_id = $1 ORDER BY m.body`, [invite.registrationId])
    expect(lines.map((x) => x.body)).toEqual([
      'Alex invited me to Junior Camp for Leo.',
      'I invited Dave to Junior Camp for Leo.',
    ])
    for (const l of lines) expect(l.title).toBe('Camp invite')

    const cards = (await todoCards(db, parent)).filter((k) => k.kind === 'event_invite')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      id: `event_invite:${invite.registrationId}`,
      text: 'Alex Rivera invited me to Junior Camp for Leo.',
      path: `/events/${eventId}?option=${optionId}`,
      badge: true,
    })
    expect(cards[0].actions).toHaveLength(1)
    expect(cards[0].actions[0]).toMatchObject({ key: 'signup', label: 'Sign up', path: `/events/${eventId}?option=${optionId}`, command: null })
    expect(cards[0].person).toMatchObject({ name: 'Alex' })

    await expect(as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })).rejects.toThrow()
  })

  it("the invite update resolves View invite to the camp page with the option preselected", async () => {
    const c = await coach()
    const { eventId, optionId } = await juniorCamp(c, 4)
    const { parent, kid } = await junior('Dave Rivera', 'Leo Kim')
    await connectTo(parent, c)
    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    const [msg] = await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE update_kind = 'invite' AND subject_type = 'registration' AND subject_id = $1`, [invite.registrationId])
    expect(msg?.id).toBeTruthy()
    await expect(resolveUpdateButtons(db, 'invite', 'registration', invite.registrationId, msg.id)).resolves.toEqual({
      action: { label: 'View invite', path: `/events/${eventId}?option=${optionId}` },
      secondAction: null,
    })
  })

  it('acceptance through the register flow claims the invite and clears the card', async () => {
    const c = await coach()
    const { eventId, optionId } = await juniorCamp(c, 1)
    const { parent, kid } = await junior('Dave Rivera', 'Leo Kim')
    await connectTo(parent, c)
    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })

    const signed = await as(parent)('events.register', { eventId, optionId, playerId: kid.id, photoConsent: true, method: 'venmo' } as never)
    expect(signed.registration.id).toBe(invite.registrationId)
    expect(await regStatus(invite.registrationId)).toBe('confirmed')
    const cards = (await todoCards(db, parent)).filter((k) => k.kind === 'event_invite')
    expect(cards).toHaveLength(0)
  })

  it('expiry sweep releases the invited seat on the business clock', async () => {
    const c = await coach()
    const { eventId, optionId } = await juniorCamp(c, 1)
    const { parent, kid } = await junior('Dave Rivera', 'Leo Kim')
    await connectTo(parent, c)
    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(0)

    await db.query(`UPDATE event_registrations SET offer_expires_at = $1 WHERE id = $2`, [new Date(businessNow().getTime() - 1000), invite.registrationId])
    expect(await expireRegistrationHolds(db, tx)).toBeGreaterThanOrEqual(1)
    expect(await regStatus(invite.registrationId)).toBe('expired')
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(1)
  })
})
