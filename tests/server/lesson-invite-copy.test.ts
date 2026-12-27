import { beforeEach, describe, expect, it } from 'vitest'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

const THURSDAY = daysFromToday(8 + ((11 - weekdayOf(daysFromToday(8))) % 7))

// Mock 4828/6029: lesson invites read "Alex invited you to a private lesson Thu at
// 7 PM." (family) / "You invited Emma to a private lesson ..." (coach).
describe('lesson invite copy (257c)', () => {
  it('renders the generic type plus day and time on both sides', async () => {
    const alex = await makeProvider('Alex Rivera')
    const emma = await makeUser('Emma Stone')
    await as(emma)('clients.join', { code: await inviteCode(alex) })
    const { threadId } = await as(emma)('messages.start', { providerId: alex.providerId })
    await as(alex)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: THURSDAY, startTime: '19:00', durationMinutes: 60, forPlayerId: emma.playerId,
    } as never)
    const family = (await as(emma)('messages.read', { threadId })).messages.filter((m) => m.kind === 'system').map((m) => m.body)
    expect(family).toContain('Alex invited you to a private lesson Thu at 7 PM.')
    const coach = (await as(alex)('messages.read', { threadId })).messages.filter((m) => m.kind === 'system').map((m) => m.body)
    expect(coach).toContain('You invited Emma to a private lesson Thu at 7 PM.')
  })
})

describe('junior named-offering invite copy (build 72 frames 2f)', () => {
  it('names the kid and the lesson title on both sides', async () => {
    const { postInviteUpdate } = await import('@/server/modules/bookings/booking-updates')
    const { db } = await import('@/server/db')
    const alex = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    const kidId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    await as(dave)('clients.join', { code: await inviteCode(alex) })
    const { threadId } = await as(dave)('messages.start', { providerId: alex.providerId })
    const lite = { id: 'bkg_copy1', providerId: alex.providerId, playerId: kidId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const sess = { providerId: alex.providerId, providerName: 'Alex Rivera', kind: 'group' as const, title: 'Cardio Tennis', startsAt: new Date('2026-12-09T14:00:00Z'), timezone: 'America/Los_Angeles' }
    await postInviteUpdate(db, lite, sess)
    const bodies = (who: typeof dave) => (as(who)('messages.read', { threadId }) as Promise<{ messages: { kind: string; body: string }[] }>).then((r) => r.messages.filter((m) => m.kind === 'system').map((m) => m.body))
    expect(await bodies(dave)).toContain('Alex invited Noah to Cardio Tennis.')
    expect(await bodies(alex)).toContain('You invited Noah to Cardio Tennis.')
  })
})

describe('junior private/hitting invite copy (build 74)', () => {
  it('names the kid with the legacy day-time item on both sides', async () => {
    const { postInviteUpdate } = await import('@/server/modules/bookings/booking-updates')
    const { db } = await import('@/server/db')
    const alex = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    const kidId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    await as(dave)('clients.join', { code: await inviteCode(alex) })
    const { threadId } = await as(dave)('messages.start', { providerId: alex.providerId })
    const lite = { id: 'bkg_copy2', providerId: alex.providerId, playerId: kidId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const bodies = (who: typeof dave) => (as(who)('messages.read', { threadId }) as Promise<{ messages: { kind: string; body: string }[] }>).then((r) => r.messages.filter((m) => m.kind === 'system').map((m) => m.body))
    await postInviteUpdate(db, { ...lite, id: 'bkg_copy_private' },
      { providerId: alex.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: new Date('2027-01-07T19:00:00-08:00'), timezone: 'America/Los_Angeles' })
    expect(await bodies(dave)).toContain('Alex invited Noah to a private lesson Thu at 7 PM.')
    expect(await bodies(alex)).toContain('You invited Noah to a private lesson Thu at 7 PM.')
    await postInviteUpdate(db, { ...lite, id: 'bkg_copy_hitting' },
      { providerId: alex.providerId, providerName: 'Alex Rivera', kind: 'hitting' as const, title: 'Paid hitting', startsAt: new Date('2027-01-07T19:00:00-08:00'), timezone: 'America/Los_Angeles' })
    expect(await bodies(dave)).toContain('Alex invited Noah to paid hitting Thu at 7 PM.')
    expect(await bodies(alex)).toContain('You invited Noah to paid hitting Thu at 7 PM.')
  })
})
