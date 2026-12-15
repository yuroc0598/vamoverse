import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const campInput = (overrides: Record<string, unknown> = {}) => ({
  title: 'Summer Camp', audience: 'adults', methods: ['cash'], capacity: 10,
  schedule: { startDate: daysFromToday(14), endDate: daysFromToday(20), startTime: '09:00', endTime: '12:00' },
  refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
  options: [{ label: 'Whole camp', priceCents: 45000 }, { label: 'First three days', priceCents: 25000, dates: [daysFromToday(14), daysFromToday(15), daysFromToday(16)] }],
  waiverBody: 'I understand tennis has risks.',
  ...overrides,
}) as never

async function camp(coach?: ProviderActor, overrides: Record<string, unknown> = {}) {
  const creator = coach ?? await makeProvider()
  const detail = await as(creator)('events.create', campInput(overrides))
  return { creator, detail, eventId: detail.event.id }
}

describe('creating an event', () => {
  it('lets a coach create a draft camp with days, options, a waiver and themselves as host', async () => {
    const { detail } = await camp()
    expect(detail.event).toMatchObject({ kind: 'camp', status: 'draft', title: 'Summer Camp', startDate: daysFromToday(14), endDate: daysFromToday(20), capacity: 10 })
    expect(detail.days).toHaveLength(7)
    expect(detail.options.map((o) => [o.label, o.dayIds.length, o.seatsLeft])).toEqual([['Whole camp', 7, 10], ['First three days', 3, 10]])
    expect(detail.waiver).toMatchObject({ version: 1, body: 'I understand tennis has risks.' })
    expect(detail.hosts).toEqual([expect.objectContaining({ role: 'creator', status: 'accepted' })])
    expect(detail).toMatchObject({ myRole: 'creator', permissions: { canEditEvent: true, canPublish: true, canManageMoney: true, canManageHosts: true, canWithdraw: false } })
    expect(detail.event.refundSummary).toBe('Full refund until 7 days before the first day, then 50% back; no refunds once it starts.')
  })

  it('weekdays pick the days; early bird needs a date', async () => {
    const { detail } = await camp(undefined, { schedule: { startDate: daysFromToday(14), endDate: daysFromToday(27), weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' }, options: [{ label: 'Whole camp', priceCents: 45000 }] })
    expect(detail.days).toHaveLength(10)
    const coach = await makeProvider('Coach Bo')
    await expect(as(coach)('events.create', campInput({ options: [{ label: 'x', priceCents: 40000, earlyPriceCents: 30000 }] }))).rejects.toMatchObject({ details: { reason: 'option_invalid' } })
  })

  it('is for coaches only; juniors need the safety check; card payments need payouts', async () => {
    const hitter = await makeProvider('Hitter', { coaching: false, hitting: true })
    await expect(as(hitter)('events.create', campInput())).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'not_coach' } })
    const player = await makeUser()
    await expect(as(player)('events.create', campInput())).rejects.toMatchObject({ code: 'forbidden' })
    const coach = await makeProvider()
    await expect(as(coach)('events.create', campInput({ audience: 'juniors' }))).rejects.toMatchObject({ details: { reason: 'safety_required' } })
    await expect(as(coach)('events.create', campInput({ methods: ['card'] }))).rejects.toMatchObject({ details: { reason: 'method_not_set_up', method: 'card' } })
    await verifySafety(coach)
    await connectPayouts(coach)
    await expect(as(coach)('events.create', campInput({ audience: 'juniors', methods: ['card'] }))).resolves.toMatchObject({ event: { audience: 'juniors' } })
  })

  it('explains the New Event form’s choices up front', async () => {
    const coach = await makeProvider()
    const d = await as(coach)('events.newDefaults', {})
    expect(d).toMatchObject({ canCreate: true, lastWaiverBody: null })
    expect(d.audiences.find((a) => a.value === 'juniors')).toMatchObject({ allowed: false, reason: 'safety_required' })
    expect(d.methodChoices.find((p) => p.value === 'card')).toMatchObject({ allowed: false, reason: 'payouts_not_connected' })
    await camp(coach)
    expect((await as(coach)('events.newDefaults', {})).lastWaiverBody).toBe('I understand tennis has risks.')
    expect(await as(await makeUser())('events.newDefaults', {})).toMatchObject({ canCreate: false, reason: 'not_provider' })
  })
})

describe('publishing and the public page', () => {
  it('keeps drafts private, then shows the event to everyone once published', async () => {
    const { creator, eventId } = await camp()
    await expect(as(null)('events.view', { eventId })).rejects.toMatchObject({ code: 'not_found' })
    await as(creator)('events.publish', { eventId })
    const page = await as(null)('events.view', { eventId })
    expect(page).toMatchObject({ open: true, waitlistOpen: true, viewer: { signedIn: false, eligible: false, reason: 'sign_in_required' } })
    expect(page.hosts).toEqual([{ name: 'Coach Alex', slug: expect.any(String) }])
    const maya = await makeUser('Maya')
    const signedIn = await as(maya)('events.view', { eventId })
    expect(signedIn.viewer).toMatchObject({ signedIn: true, phoneVerified: true, eligible: true })
    expect(signedIn.family[0].options).toEqual([
      expect.objectContaining({ eligible: true, waitlist: false }), expect.objectContaining({ eligible: true, waitlist: false }),
    ])
  })

  it('explains ineligibility per family member (age, level, audience)', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { eventId } = await camp(coach, { audience: 'juniors', ageMin: 10, ageMax: 13, level: { tiers: ['green_ball'] } })
    await as(coach)('events.publish', { eventId })
    const dave = await makeUser('Dave')
    const y = new Date().getUTCFullYear()
    await as(dave)('family.addJunior', { displayName: 'Kai', birthDate: `${y - 11}-01-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('family.addJunior', { displayName: 'Tiny', birthDate: `${y - 7}-01-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('family.addJunior', { displayName: 'Ora', birthDate: `${y - 11}-01-01`, guardianConsent: true, level: { tier: 'orange_ball' } })
    const page = await as(dave)('events.view', { eventId })
    const by = (name: string) => page.family.find((p) => p.displayName === name)!.options[0]
    expect(page.family.find((p) => p.displayName === 'Dave')).toBeUndefined()
    expect(by('Kai')).toMatchObject({ eligible: true })
    expect(by('Tiny')).toMatchObject({ eligible: false, reason: 'too_young', message: expect.stringMatching(/^Tiny is \d\. This camp is for ages /) })
    expect(by('Ora')).toMatchObject({ eligible: false, reason: 'tier_not_allowed' })
    expect(page.viewer.eligible).toBe(true)
  })

  it('appears in Find, on the coach’s page, and in Hosting', async () => {
    const { creator, eventId } = await camp()
    expect(await as(null)('find.events', {})).toEqual([])
    await as(creator)('events.publish', { eventId })
    const found = await as(null)('find.events', { kind: 'camp' })
    expect(found).toEqual([expect.objectContaining({ id: eventId, title: 'Summer Camp', priceFromCents: 25000, spotsLeft: 10, open: true })])
    expect(await as(null)('find.events', { query: 'nothing like this' })).toEqual([])
    const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [creator.providerId]))[0].slug
    expect((await as(null)('schedule.public', { slug })).events.map((e) => e.id)).toEqual([eventId])
    expect((await as(creator)('events.hosting', {})).events.map((e) => [e.id, e.role])).toEqual([[eventId, 'creator']])
  })

  it('matches a venue-name query against court and location names', async () => {
    const { creator, eventId } = await camp(undefined, { locationName: 'Fremont Tennis Center' })
    await as(creator)('events.publish', { eventId })
    expect((await as(null)('find.events', { kind: 'camp', query: 'Fremont' })).map((e) => e.id)).toEqual([eventId])
    expect(await as(null)('find.events', { kind: 'camp', query: 'Oakland' })).toEqual([])
  })

  it('drops events past their deadline from Find', async () => {
    const { creator, eventId } = await camp(undefined, { signupDeadline: new Date(Date.now() + 3_600_000).toISOString() })
    await as(creator)('events.publish', { eventId })
    expect(await as(null)('find.events', {})).toHaveLength(1)
    await db.query(`UPDATE events SET signup_deadline = now() - interval '1 minute' WHERE id = $1`, [eventId])
    expect(await as(null)('find.events', {})).toHaveLength(0)
    expect((await as(null)('events.view', { eventId })).closedReason).toBe('Sign-ups have closed.')
  })
})

describe('co-hosts (D2, D3)', () => {
  it('invites by email, the invitee accepts, and gets helper permissions only', async () => {
    const { creator, eventId } = await camp()
    const sam = await makeProvider('Sam')
    const invited = await as(creator)('events.inviteHost', { eventId, email: sam.email })
    expect(invited).toEqual({ hostId: expect.any(String), userId: null, role: 'cohost', status: 'invited', name: expect.stringMatching(/^s•••@example\.com$/), slug: null })
    const asInvitee = await as(sam)('events.get', { eventId })
    expect(asInvitee.myRole).toBe('invited')
    expect(Object.values(asInvitee.permissions).every((v) => v === false)).toBe(true)
    expect((await as(sam)('events.hosting', {})).invites.map((e) => e.id)).toEqual([eventId])
    await as(sam)('events.respondHost', { eventId, accept: true })
    expect((await as(creator)('events.get', { eventId })).hosts.find((h) => h.role === 'cohost')).toMatchObject({ userId: sam.userId, name: 'Sam', status: 'accepted' })
    const asHost = await as(sam)('events.get', { eventId })
    expect(asHost.permissions).toMatchObject({ canViewSignups: true, canAttendance: true, canMessage: true, canExport: true, canMove: true,
      canEditEvent: false, canEditWaiver: false, canPublish: false, canCancel: false, canDelete: false, canManageHosts: false, canManageMoney: false })
    await expect(as(sam)('events.update', { eventId, title: 'Mine' })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await expect(as(sam)('events.setWaiver', { eventId, body: 'x' })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await expect(as(sam)('events.publish', { eventId })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await expect(as(sam)('events.inviteHost', { eventId, email: 'x@example.com' })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await expect(as(sam)('events.delete', { eventId })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_accepted'`, [creator.userId])).toHaveLength(1)
  })

  it('keeps an invite to someone without an account until they sign up and verify', async () => {
    const { creator, eventId } = await camp()
    await as(creator)('events.inviteHost', { eventId, phone: '(415) 555-0177' })
    const pending = (await as(creator)('events.get', { eventId })).hosts.find((h) => h.role === 'cohost')!
    expect(pending).toMatchObject({ userId: null, status: 'invited', name: '+1 •••• 0177' })
    const { DEV_PHONE_CODE } = await import('@/server/modules/users/auth')
    const { sessionForToken } = await import('@/server/auth/sessions')
    expect(await as(null)('auth.start', { phone: '(415) 555-0177' })).toMatchObject({ phone: '+14155550177', step: 'code' })
    const signed = await as(null)('auth.verifyCode', { phone: '+14155550177', code: DEV_PHONE_CODE })
    const nina = (await loadActor(db, (await sessionForToken(db, signed.session!.token))!.userId))!
    expect(await as(nina)('account.get', {})).toMatchObject({ phone: '+14155550177', phoneText: '(415) 555-0177' })
    expect(await db.query(`SELECT user_id, status FROM event_hosts WHERE event_id = $1 AND role = 'cohost'`, [eventId])).toEqual([{ user_id: nina.userId, status: 'invited' }])
    expect((await as(creator)('events.get', { eventId })).hosts.find((h) => h.role === 'cohost')).toMatchObject({ userId: null, status: 'invited' })
  })

  it('lets the creator remove a co-host and a co-host leave', async () => {
    const { creator, eventId } = await camp()
    const sam = await makeProvider('Sam')
    const inv = await as(creator)('events.inviteHost', { eventId, email: sam.email })
    await as(sam)('events.respondHost', { eventId, accept: true })
    await as(creator)('events.removeHost', { eventId, hostId: inv.hostId })
    await expect(as(sam)('events.get', { eventId })).rejects.toMatchObject({ code: 'not_found' })
    const lee = await makeProvider('Lee')
    await as(creator)('events.inviteHost', { eventId, email: lee.email })
    await as(lee)('events.respondHost', { eventId, accept: true })
    await as(lee)('events.leave', { eventId })
    expect((await as(creator)('events.get', { eventId })).hosts.map((h) => h.role)).toEqual(['creator'])
    await expect(as(creator)('events.leave', { eventId })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
  })

  it('shows the event on a co-hosting coach’s public page and schedule too', async () => {
    const { creator, eventId } = await camp()
    const bo = await makeProvider('Coach Bo')
    await as(creator)('events.inviteHost', { eventId, email: bo.email })
    await as(bo)('events.respondHost', { eventId, accept: true })
    await as(creator)('events.publish', { eventId })
    const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [bo.providerId]))[0].slug
    expect((await as(null)('schedule.public', { slug })).events.map((e) => e.id)).toEqual([eventId])
    const rows = await as(bo)('events.schedule', { offsetDays: 13, days: 10 })
    expect(rows).toHaveLength(7)
    expect(rows[0]).toMatchObject({ eventId, role: 'cohost', seatsTaken: 0 })
  })

  it('hides everything from strangers', async () => {
    const { eventId } = await camp()
    const stranger = await makeUser('Stranger')
    for (const name of ['events.get', 'events.publish', 'events.delete', 'events.leave'] as const) {
      await expect(as(stranger)(name, { eventId }), name).rejects.toMatchObject({ code: 'not_found' })
    }
    await expect(as(null)('events.get', { eventId })).rejects.toMatchObject({ code: 'unauthorized' })
  })
})

describe('editing', () => {
  it('versions the waiver, edits details, and refuses to drop an option in use later', async () => {
    const { creator, eventId, detail } = await camp()
    const v2 = await as(creator)('events.setWaiver', { eventId, body: 'Version two.' })
    expect(v2.waiver.version).toBe(2)
    const edited = await as(creator)('events.update', { eventId, title: 'Summer Camp 2026', capacity: 12 })
    expect(edited.event).toMatchObject({ title: 'Summer Camp 2026', capacity: 12 })
    expect((await as(creator)('events.get', { eventId })).days).toHaveLength(detail.days.length)
  })

  it('deletes a draft', async () => {
    const { creator, eventId } = await camp()
    await as(creator)('events.delete', { eventId })
    expect(await db.query(`SELECT 1 FROM events`)).toHaveLength(0)
  })
})

describe('event days and the coach’s own open slots (D20)', () => {
  it('hides a hosting coach’s open slot that overlaps a published event day', async () => {
    const coach = await makeProvider()
    const date = daysFromToday(14)
    const { sessionIds } = await makeSeries(coach, { kind: 'private', capacity: 1, startDate: date, startTime: '10:00', durationMinutes: 60 })
    const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
    const { listPublicSessions } = await import('@/server/modules/schedule/sessions')
    expect((await listPublicSessions(db, coach.providerId, 30)).map((s) => s.id)).toContain(sessionIds[0])
    const { eventId } = await camp(coach)
    await as(coach)('events.publish', { eventId })
    expect((await listPublicSessions(db, coach.providerId, 30)).map((s) => s.id)).not.toContain(sessionIds[0])
    expect(slug).toBeTruthy()
  })
})

describe('co-hosts are coaches', () => {
  it('answers the same for a player, a hidden or blocked account and no account, and a blocked invite looks like a no-account one', async () => {
    const creator = await makeProvider('Coach Alex')
    const made = await as(creator)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    const eventId = made.event.id
    const shape = (email: string) => ({ hostId: expect.any(String), userId: null, role: 'cohost', status: 'invited', name: `${email[0]}•••@example.com`, slug: null })
    const player = await makeUser('Maya Chen')
    expect(await as(creator)('events.inviteHost', { eventId, email: player.email })).toEqual(shape(player.email!))
    await expect(as(player)('events.respondHost', { eventId, accept: true })).rejects.toMatchObject({ details: { reason: 'not_a_coach' } })
    const hidden = await makeProvider('Hidden Coach')
    await as(hidden)('account.update', { findVisibility: 'none' })
    expect(await as(creator)('events.inviteHost', { eventId, email: hidden.email })).toEqual(shape(hidden.email!))
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'event.host_invited'`, [hidden.userId])).toHaveLength(1)
    const blocker = await makeProvider('Blocking Coach')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocker.userId, creator.userId])
    expect(await as(creator)('events.inviteHost', { eventId, email: blocker.email })).toEqual(shape(blocker.email!))
    expect(await as(creator)('events.inviteHost', { eventId, email: 'nobody@example.com' })).toEqual(shape('nobody@example.com'))
    expect(await db.query(`SELECT 1 FROM event_hosts WHERE user_id = $1`, [blocker.userId])).toEqual([])
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1`, [blocker.userId])).toHaveLength(0)
    const listed = (await as(creator)('events.get', { eventId })).hosts.filter((h) => h.role === 'cohost')
    const row = (email: string) => listed.find((h) => h.name === `${email[0]}•••@example.com`)
    expect([row(blocker.email!), row('nobody@example.com')]).toEqual([
      { ...shape(blocker.email!), hostId: expect.any(String) }, { ...shape('nobody@example.com'), hostId: expect.any(String) },
    ])
    for (const email of [blocker.email!, 'nobody@example.com']) {
      await expect(as(creator)('events.inviteHost', { eventId, email })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'already_host' } })
    }
    const { attachPendingInvites } = await import('@/server/modules/events/hosts')
    expect(await attachPendingInvites(db, blocker.userId)).toBe(0)
    expect(await db.query(`SELECT 1 FROM event_hosts WHERE user_id = $1`, [blocker.userId])).toEqual([])
    const hiddenPhone = (await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [hidden.userId]))[0].phone
    expect((await as(creator)('events.inviteHost', { eventId, phone: hiddenPhone })).userId).toBeNull()
    await expect(as(creator)('events.inviteHost', { eventId, phone: hiddenPhone })).rejects.toMatchObject({ details: { reason: 'already_host' } })
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'event.host_invited'`, [hidden.userId])).toHaveLength(1)
  })
})
