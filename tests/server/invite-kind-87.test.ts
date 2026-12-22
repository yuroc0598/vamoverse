import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { daysFromToday } from '@/lib/time'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

type UpdateMsg = { id: string; update: { kind: string; inviteKind: string | null } | null }

async function bookingInviteKind(kind: string): Promise<string | null> {
  const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: kind === 'hitting' })
  await verifySafety(coach)
  const capacity = kind === 'private' || kind === 'hitting' ? 1 : kind === 'semi_private' ? 2 : 4
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', kind, audience: 'all', capacity })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
  await as(coach)('bookings.invite', { sessionId: sid, playerId: (maya as unknown as { playerId: string }).playerId })
  const r = await as(maya)('messages.read', { threadId: direct }) as unknown as { messages: UpdateMsg[] }
  return r.messages.find((m) => m.update?.kind === 'invite')!.update!.inviteKind
}

async function eventInviteKind(eventKind: string): Promise<string | null> {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const detail = await as(coach)('events.create', {
    title: 'Summer Event', kind: eventKind, audience: 'juniors', methods: ['cash'], capacity: eventKind === 'match' ? 16 : 4,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: eventKind === 'match'
      ? [{ label: 'Open singles', priceCents: 5000, capacity: 8, division: { format: 'singles', gender: 'open' } }]
      : [{ label: 'Full', priceCents: 5000 }],
  } as never)
  await as(coach)('events.publish', { eventId: (detail as unknown as { event: { id: string } }).event.id })
  const optionId = (await as(coach)('events.get', { eventId: (detail as unknown as { event: { id: string } }).event.id })).options[0].id
  const parent = await makeUser('Dave Kim')
  const kid = await as(parent)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`, guardianConsent: true, level: { tier: 'green_ball' } })
  const signed = await as(parent)('events.register', { eventId: (detail as unknown as { event: { id: string } }).event.id, optionId, playerId: (kid as unknown as { id: string }).id, photoConsent: true, method: 'cash' } as never) as unknown as { registration: { id: string } }
  await as(parent)('clients.join', { code: await inviteCode(coach) }).catch(() => null)
  const direct = (await as(parent)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
  const { postUpdate } = await import('@/server/modules/messaging/updates')
  const { db } = await import('@/server/db')
  await postUpdate(db, { kind: 'invite', eventKey: `invite:${signed.registration.id}:t1`, actor: 'coach',
    target: { direct: { providerId: coach.providerId, familyUserId: parent.userId } },
    params: { coach: 'Alex', family: 'Leo', item: 'Summer Event', who: 'Leo' },
    subject: { type: 'registration', id: signed.registration.id } })
  const r = await as(parent as unknown as Actor)('messages.read', { threadId: direct }) as unknown as { messages: UpdateMsg[] }
  return r.messages.find((m) => m.update?.kind === 'invite')!.update!.inviteKind
}

describe('row-4: typed invite kind on direct-read', () => {
  it.each([['private', 'private'], ['group', 'group'], ['semi_private', 'private'], ['hitting', 'hitting']])('booking invite kind %s maps to %s', async (kind, expected) => {
    expect(await bookingInviteKind(kind)).toBe(expected)
  })

  it.each([['camp', 'camp'], ['match', 'tournament']])('registration invite kind %s maps to %s', async (kind, expected) => {
    expect(await eventInviteKind(kind)).toBe(expected)
  })

  it('non-invite rows carry null; recap carries the kind', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', audience: 'all', capacity: 1, methods: ['cash'], priceCents: 9000 })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const direct = (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
    const inv = await as(coach)('bookings.invite', { sessionId: sid, playerId: (maya as unknown as { playerId: string }).playerId }) as unknown as { bookingId: string }
    await as(maya)('bookings.acceptInvite', { bookingId: inv.bookingId })
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    const r = await as(maya)('messages.read', { threadId: direct }) as unknown as { messages: UpdateMsg[] }
    const moved = r.messages.find((m) => m.update?.kind === 'booking_moved')!
    expect(moved.update!.inviteKind).toBeNull()
    const recap = await as(maya)('messages.threadEvents', { threadId: direct }) as unknown as {
      recap: { kind: string; inviteKind: string | null }[] }
    expect(recap.recap.find((e) => e.kind === 'invite')?.inviteKind).toBe('private')
  })
})
