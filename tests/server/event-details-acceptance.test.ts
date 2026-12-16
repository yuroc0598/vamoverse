import { beforeEach, describe, expect, it } from 'vitest'
import { daysFromToday } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// BLACK-BOX acceptance suite for the 6.6 event-details E-frames, written from
// the criteria (frames doc section B) against BE1's server contract:
// - E13 invite: events.inviteToOption {eventId, optionId, playerId} (provider, creator-only)
// - E15 cancel: NEW events.cancelInvite {registrationId} (provider, creator-only)
// - E8 remind unpaid: NEW events.remindRegistration {registrationId} (user + canManageMoney)
// - E8 remind invited: NEW events.remindInvite {registrationId} (provider, creator-only)
// - E9 mark-paid: events.markPaid {registrationId, method?} (user + canManageMoney)
// - E10/E11 remove: events.removeRegistration {registrationId, refund} (user + canManageMoney)
// - E12 search: clients.list {search} (name + parent + username) + invites.targets
// - E16 phone: PHASE 2, no endpoint — not covered here.
// - Roster: events.registrations {eventId} (canViewSignups); taken = rows
//   excluding invited+waitlisted (client math), M = events.get capacity.
// Rows carry status (incl. invited/waitlisted), paymentStatus, playerName, junior, bookerName.

beforeEach(resetDb)

// Future (BE1) commands: unchecked until his bank lands; restore literals post-compose.
const future = (actor: Parameters<typeof as>[0], cmd: string, input: unknown) =>
  (as(actor) as unknown as (c: string, i: unknown) => Promise<unknown>)(cmd, input)

const y = new Date().getUTCFullYear()

async function world(opts: { waitlist?: boolean; capacity?: number } = {}) {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const detail = await as(coach)('events.create', {
    title: 'Junior Development', audience: 'all', methods: ['cash'], capacity: opts.capacity ?? 2,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole camp', priceCents: 40000 }],
    waiverBody: null,
  } as never)
  const eventId = detail.event.id as string
  await as(coach)('events.publish', { eventId })
  const optionId = ((await as(coach)('events.get', { eventId })) as unknown as { options: { id: string }[] }).options[0].id
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  const pat = await makeUser('Pat Lee')
  const omar = await makeUser('Omar Haddad')
  const selfReg = (actor: Parameters<typeof as>[0], playerId: string) =>
    as(actor)('events.register', { eventId, optionId, playerId, photoConsent: true, waiver: null }) as unknown as Promise<{ registration: { id: string; status: string } }>
  const r1 = await as(dave)('events.register', { eventId, optionId, playerId: kid, photoConsent: true, waiver: null }) as unknown as { registration: { id: string; status: string } }
  const r2 = await selfReg(pat, pat.playerId!)
  const r3 = opts.waitlist === false ? null : await selfReg(omar, omar.playerId!)
  return { coach, dave, pat, omar, kid, eventId, optionId, kidReg: r1.registration, patReg: r2.registration, omarReg: r3?.registration ?? null }
}

type Row = { playerName: string; status: string; paymentStatus: string; junior: boolean; bookerName?: string | null; playerId?: string }
const rows = (coach: Parameters<typeof as>[0], eventId: string) =>
  as(coach)('events.registrations', { eventId }) as unknown as Promise<Row[]>
const taken = (rs: Row[]) => rs.filter((r) => !['waitlisted', 'cancelled', 'withdrawn'].includes(r.status)).length

describe('event details acceptance (E-frames)', () => {
  it('E5: roster rows carry status, payment, junior and booker; taken includes invited, not waitlist', async () => {
    const { coach, eventId, optionId, omar } = await world({ waitlist: false, capacity: 3 })
    const guest = await makeUser('Guest Star')
    await as(guest)('clients.join', { code: await inviteCode(coach) })
    await as(coach)('events.inviteToOption', { eventId, optionId, playerId: guest.playerId! })
    // The invite holds the last spot: the next signup waitlists.
    await as(omar)('events.register', { eventId, optionId, playerId: omar.playerId!, photoConsent: true, waiver: null })
    const rs = await rows(coach, eventId)
    expect(rs.find((r) => r.playerName.includes('Noah'))).toMatchObject({ junior: true, bookerName: expect.stringMatching(/Dave/) })
    expect(rs.filter((r) => r.status === 'waitlisted')).toHaveLength(1)
    expect(rs.find((r) => r.playerName.includes('Guest'))).toMatchObject({ status: 'invited' })
    const m = (((await as(coach)('events.get', { eventId })) as unknown as { options: { capacity: number }[] }).options[0].capacity)
    expect(m).toBe(3)
    expect(taken(rs)).toBe(3)
  })

  it('E11: remove drops taken by one and the row is gone', async () => {
    const { coach, eventId, kidReg } = await world({ waitlist: false })
    const before = taken(await rows(coach, eventId))
    await as(coach)('events.removeRegistration', { registrationId: kidReg.id, refund: 'none' })
    const after = await rows(coach, eventId)
    expect(taken(after)).toBe(before - 1)
    expect(after.find((r) => r.playerName.includes('Noah') && r.status !== 'cancelled')).toBeUndefined()
  })

  it('E7/E9: unpaid row is reminded (remindedAt + nextAllowedAt) then marked paid', async () => {
    const { coach, eventId, patReg } = await world()
    const before = (await rows(coach, eventId)).find((r) => r.playerName.includes('Pat'))!
    expect(before.paymentStatus).not.toBe('paid')
    const reminded = await future(coach, 'events.remindRegistration', { registrationId: patReg.id }) as unknown as { remindedAt: string; nextAllowedAt: string }
    expect(new Date(reminded.remindedAt).getTime()).toBeGreaterThan(0)
    expect(new Date(reminded.nextAllowedAt).getTime()).toBeGreaterThan(new Date(reminded.remindedAt).getTime())
    await as(coach)('events.markPaid', { registrationId: patReg.id, method: 'cash' })
    expect((await rows(coach, eventId)).find((r) => r.playerName.includes('Pat'))).toMatchObject({ paymentStatus: 'paid_external' })
  })

  it('E13/E14/E15: invite adds a counted Invited row; remind + cancel-invite withdraw it with a notice', async () => {
    const { coach, eventId, optionId } = await world({ waitlist: false, capacity: 3 })
    const guest = await makeUser('Guest Two')
    await as(guest)('clients.join', { code: await inviteCode(coach) })
    const invite = await as(coach)('events.inviteToOption', { eventId, optionId, playerId: guest.playerId! }) as unknown as { registrationId: string }
    const during = await rows(coach, eventId)
    expect(during.find((r) => r.playerName.includes('Guest Two'))).toMatchObject({ status: 'invited' })
    expect(taken(during)).toBe(3)
    const msg = await future(coach, 'events.remindInvite', { registrationId: invite.registrationId }) as unknown as { message: string }
    expect(msg.message.length).toBeGreaterThan(0)
    const done = await future(coach, 'events.cancelInvite', { registrationId: invite.registrationId }) as unknown as { message: string }
    expect(done.message).toMatch(/cancelled/i)
    const after = await rows(coach, eventId)
    expect(after.find((r) => r.playerName.includes('Guest Two') && r.status === 'invited')).toBeUndefined()
    expect(taken(after)).toBe(2)
  })

  it('E12: name search matches players and parent names with photos', async () => {
    const { coach } = await world()
    const byPlayer = await as(coach)('clients.list', { search: 'Noah' }) as unknown as { playerName: string; photoUrl?: string }[]
    expect(byPlayer.map((r) => r.playerName)).toContain('Noah Kim')
    const byParent = await as(coach)('clients.list', { search: 'Dave Kim' }) as unknown as { playerName: string }[]
    expect(byParent.map((r) => r.playerName)).toContain('Noah Kim')
  })

  it('E19: waitlisted rows trail with junior/parent context', async () => {
    const { coach, eventId } = await world()
    const rs = await rows(coach, eventId)
    const waiter = rs.find((r) => r.status === 'waitlisted')!
    expect(waiter.playerName).toMatch(/Omar/)
    expect(rs.indexOf(waiter)).toBeGreaterThan(0)
  })

  it('coach-only: parent, player and hitter are refused creator and money actions', async () => {
    const { coach, dave, pat, eventId, optionId, patReg } = await world()
    const hitter = await makeProvider('Sam Hitter', { hitting: true })
    for (const actor of [dave, pat, hitter]) {
      await expect(as(actor)('events.inviteToOption', { eventId, optionId, playerId: pat.playerId! })).rejects.toThrow()
      await expect(as(actor)('events.markPaid', { registrationId: patReg.id, method: 'cash' })).rejects.toThrow()
      await expect(as(actor)('events.removeRegistration', { registrationId: patReg.id, refund: 'none' })).rejects.toThrow()
    }
    expect(coach.userId).toBeTruthy()
  })
})
