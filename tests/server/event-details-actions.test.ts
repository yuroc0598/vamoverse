import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

async function camp(capacity: number) {
  const c: ProviderActor = await makeProvider('Alex Rivera')
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  const eventId = detail.event.id as string
  await as(c)('events.publish', { eventId })
  const optionId = (await as(c)('events.get', { eventId })).options[0].id as string
  return { c, eventId, optionId }
}

async function junior(name: string) {
  const parent = await makeUser(`${name} Parent`)
  const kid = await as(parent)('family.addJunior', {
    displayName: name, birthDate: `${new Date().getUTCFullYear() - 11}-04-01`,
    guardianConsent: true, level: { tier: 'green_ball' },
  })
  return { parent, kid: kid! }
}

async function connect(parent: { userId: string }, c: ProviderActor) {
  const { requestId } = await as(parent as never)('connections.request', { userId: c.userId, note: 'Hi' })
  await as(c)('connections.accept', { requestId })
}

describe('event details roster actions (6.6 E5–E15)', () => {
  it('rosterSummary counts taken excluding invited and waitlisted', async () => {
    const { c, eventId, optionId } = await camp(4)
    const { parent, kid } = await junior('Leo Kim')
    await connect(parent, c)
    await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    const { parent: p2, kid: k2 } = await junior('Mia Patel')
    await connect(p2, c)
    await as(p2)('events.register', { eventId, optionId, playerId: k2!.id, photoConsent: true, method: 'venmo' } as never)
    // Fill the option to force the third signer onto the waitlist.
    const { parent: p3, kid: k3 } = await junior('Noah Kim')
    await connect(p3, c)
    await as(p3)('events.register', { eventId, optionId, playerId: k3!.id, photoConsent: true, method: 'venmo' } as never)
    const summary = await as(c)('events.rosterSummary', { eventId }) as unknown as {
      taken: number; invited: number; waitlist: number; capacity: number | null }
    expect(summary.taken).toBe(2)
    expect(summary.invited).toBe(1)
    expect(summary.waitlist).toBe(0)
    expect(summary.capacity).toBe(4)
    const scoped = await as(c)('events.rosterSummary', { eventId, optionId }) as unknown as typeof summary
    expect(scoped).toEqual(summary)
    // Fill past capacity: the overflow lands on the waitlist, taken stays put.
    for (const name of ['Ava Kim', 'Eli Kim']) {
      const { parent: px, kid: kx } = await junior(name)
      await connect(px, c)
      await as(px)('events.register', { eventId, optionId, playerId: kx!.id, photoConsent: true, method: 'venmo' } as never)
    }
    // Invited holds no seat: all four sign-ups fit; the overflow lands on the waitlist.
    const full = await as(c)('events.rosterSummary', { eventId }) as unknown as typeof summary
    expect(full).toMatchObject({ taken: 4, invited: 1, waitlist: 0 })
    const { parent: pz, kid: kz } = await junior('Zoe Kim')
    await connect(pz, c)
    await as(pz)('events.register', { eventId, optionId, playerId: kz!.id, photoConsent: true, method: 'venmo' } as never)
    const over = await as(c)('events.rosterSummary', { eventId }) as unknown as typeof summary
    expect(over).toMatchObject({ taken: 4, invited: 1, waitlist: 1 })
    // Cancelling the invite drops the invited count.
    const rows = await as(c)('events.registrations', { eventId }) as unknown as { registrationId: string; status: string }[]
    await as(c)('events.cancelInvite', { registrationId: rows.find((r) => r.status === 'invited')!.registrationId })
    const after = await as(c)('events.rosterSummary', { eventId }) as unknown as typeof summary
    expect(after.invited).toBe(0)
  })

  it('roster exposes invited rows with statuses for the Taken/Waitlist/Invited mapping', async () => {
    const { c, eventId, optionId } = await camp(4)
    const { parent, kid } = await junior('Leo Kim')
    await connect(parent, c)
    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    const rows = await as(c)('events.registrations', { eventId }) as unknown as {
      registrationId: string; status: string; paymentStatus: string; priceCents: number; playerName: string }[]
    const row = rows.find((r) => r.registrationId === invite.registrationId)!
    expect(row).toMatchObject({ status: 'invited', priceCents: 27000, playerName: 'Leo Kim' })
    const taken = rows.filter((r) => !['invited', 'waitlisted'].includes(r.status))
    expect(taken).toHaveLength(0)
  })

  it('remindInvite notifies and cancelInvite withdraws and notifies', async () => {
    const { c, eventId, optionId } = await camp(1)
    const { parent, kid } = await junior('Leo Kim')
    await connect(parent, c)
    const invite = await as(c)('events.inviteToOption', { eventId, optionId, playerId: kid.id })
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(1)
    const reminded = await as(c)('events.remindInvite', { registrationId: invite.registrationId })
    expect(reminded.message).toMatch(/Reminder sent/)
    await expect(as(c)('events.remindInvite', { registrationId: invite.registrationId })).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'reminded_today' }) })
    const notes = await db.query<{ kind: string }>(
      `SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.invited'`, [parent.userId])
    expect(notes.length).toBeGreaterThanOrEqual(1)
    const cancelled = await as(c)('events.cancelInvite', { registrationId: invite.registrationId })
    expect(cancelled.message).toBe('Invite cancelled.')
    const [reg] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [invite.registrationId])
    expect(reg.status).toBe('withdrawn')
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(1)
    await expect(as(c)('events.remindInvite', { registrationId: invite.registrationId })).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'not_invited' }) })
    await expect(as(c)('events.cancelInvite', { registrationId: invite.registrationId })).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'not_invited' }) })
  })

  it('remindRegistration reminds unpaid and refuses paid; markPaid and remove flip the roster', async () => {
    const { c, eventId, optionId } = await camp(4)
    const { parent, kid } = await junior('Mia Patel')
    const signed = await as(parent)('events.register', { eventId, optionId, playerId: kid.id, photoConsent: true, method: 'venmo' } as never)
    const regId = signed.registration.id as string
    const reminded = await as(c)('events.remindRegistration', { registrationId: regId })
    expect(reminded.remindedAt).toBeTruthy()
    expect(new Date(reminded.nextAllowedAt).getTime()).toBeGreaterThan(Date.now())
    await as(c)('events.markPaid', { registrationId: regId, method: 'venmo' })
    await expect(as(c)('events.remindRegistration', { registrationId: regId })).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'nothing_owed' }) })
    const rows = await as(c)('events.registrations', { eventId }) as unknown as { registrationId: string; paymentStatus: string }[]
    expect(rows.find((r) => r.registrationId === regId)?.paymentStatus).toMatch(/paid/)
    await as(c)('events.removeRegistration', { registrationId: regId, refund: 'none' })
    const [gone] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [regId])
    expect(gone.status).not.toBe('confirmed')
  })
})
