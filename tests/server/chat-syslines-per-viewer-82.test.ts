import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

type SysMsg = { body: string; system: { kind: string } | null; personSpans?: { userId: string; start: number; length: number; name: string }[] }

const syslines = async (who: Actor, threadId: string): Promise<SysMsg[]> =>
  ((await as(who)('messages.read', { threadId })).messages as SysMsg[]).filter((m) => m.system)

describe('Build 82 C#9: booked/joined lines resolve per viewer on read', () => {
  it('adult self-book spans the subject for the family and "with you" for the coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', capacity: 1, kind: 'private' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid })
    const { threadId } = await as(maya)('messages.start', { providerId: coach.providerId })
    const [line] = await syslines(maya, threadId)
    expect(line.body).toMatch(/^Maya booked a private lesson with Alex for /)
    // Family viewer: the subject resolves to themselves.
    expect(line.personSpans).toContainEqual({ userId: maya.userId, start: 0, length: 4, name: 'Maya' })
    const [coachLine] = await syslines(coach, threadId)
    expect(coachLine.body).toBe(line.body)
    // Coach viewer: the "with {coach}" segment resolves to themselves.
    expect(coachLine.personSpans).toContainEqual({
      userId: coach.userId, start: line.body.indexOf('with Alex') + 5, length: 4, name: 'Alex',
    })
  })

  it('coach-self booking spans both viewers (subject you, with you)', async () => {
    const alex = await makeProvider('Alex Rivera')
    const sam = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await as(sam)('account.setLevel', { playsTennis: true, level: { utrSingles: 4.5 } })
    const { sessionIds: [sid] } = await makeSeries(alex, { title: 'Private', capacity: 1, kind: 'private' })
    await as(sam)('bookings.create', { sessionId: sid })
    const { threadId } = await as(sam)('messages.start', { providerId: alex.providerId })
    const [samLine] = await syslines(sam, threadId)
    expect(samLine.body).toMatch(/^Sam booked a private lesson with Alex for /)
    expect(samLine.personSpans).toContainEqual({ userId: sam.userId, start: 0, length: 3, name: 'Sam' })
    const [alexLine] = await syslines(alex, threadId)
    expect(alexLine.personSpans).toContainEqual({
      userId: alex.userId, start: samLine.body.indexOf('with Alex') + 5, length: 4, name: 'Alex',
    })
  })

  it('joined lines span the joiner and the coach possessive for both viewers', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await as(dave)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(dave)('messages.start', { providerId: coach.providerId })
    const [line] = await syslines(dave, threadId)
    expect(line.body).toBe('Dave joined through Alex’s link')
    const withSpan = { userId: coach.userId, start: line.body.indexOf('Alex'), length: 4, name: 'Alex' }
    expect(line.personSpans).toContainEqual({ userId: dave.userId, start: 0, length: 4, name: 'Dave' })
    expect(line.personSpans).toContainEqual(withSpan)
    const [coachLine] = await syslines(coach, threadId)
    expect(coachLine.body).toBe(line.body)
    expect(coachLine.personSpans).toContainEqual(withSpan)
  })

  it('junior-subject booked lines span the coach; the kid stays canonical (fail-closed)', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2015-03-01', guardianConsent: true, level: { tier: 'green_ball' } } as never))!.id
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', capacity: 1, kind: 'private', audience: 'all' })
    await as(dave)('bookings.create', { sessionId: sid, playerIds: [mia], method: 'venmo' })
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia })
    const { threadId } = await as(dave)('messages.start', { providerId: coach.providerId })
    const booked = (await syslines(dave, threadId)).find((m) => m.system?.kind === 'booked')!
    expect(booked.body).toMatch(/^Mia booked a private lesson with Alex for /)
    expect(booked.personSpans).toContainEqual({
      userId: coach.userId, start: booked.body.indexOf('with Alex') + 5, length: 4, name: 'Alex',
    })
    expect((booked.personSpans ?? []).some((s) => booked.body.slice(s.start, s.start + s.length) === 'Mia')).toBe(false)
  })
})
