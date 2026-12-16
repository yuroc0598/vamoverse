import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { loadActor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeProvider, verifyMobile } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function camp() {
  const creator = await makeProvider('Coach Alex')
  const made = await as(creator)('events.create', {
    title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 10,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(21), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
  } as never)
  return { creator, eventId: made.event.id as string }
}

// A brand-new coach who signs up by phone after being invited.
async function registerCoach(phone: string, name: string) {
  const { DEV_PHONE_CODE } = await import('@/server/modules/users/auth')
  const { sessionForToken } = await import('@/server/auth/sessions')
  await as(null)('auth.start', { phone })
  const digits = phone.replace(/\D/g, '')
  const signed = await as(null)('auth.verifyCode', { phone: `+1${digits}`, code: DEV_PHONE_CODE }) as unknown as { session: { token: string } | null }
  const actor = (await loadActor(db, (await sessionForToken(db, signed.session!.token))!.userId))!
  // Mirror makeUser(verified): a registered phone alone leaves password
  // unset, which gates onboarding — stamping it keeps created_at (newness).
  await verifyMobile(actor, `+1${digits}`)
  await as(actor)('onboarding.complete', { displayName: name, adult: true, offersCoaching: true, offersHitting: false, playsTennis: false })
  return (await loadActor(db, actor.userId))!
}

const hosts = (eventId: string) => db.query<{ id: string; user: string | null; status: string }>(
  `SELECT id, user_id AS "user", status FROM event_hosts WHERE event_id = $1 AND role = 'cohost' ORDER BY invited_at, id`, [eventId])

describe('co-host invites without email, gated by host approval (77-3)', () => {
  it('rejects email invites with a clear reason and stores nothing', async () => {
    const { creator, eventId } = await camp()
    await expect(as(creator)('events.inviteHost', { eventId, email: 'x@example.com' }))
      .rejects.toMatchObject({ code: 'bad_request', details: { reason: 'email_invites_removed' } })
    expect(await hosts(eventId)).toEqual([])
  })

  it('a new user who registers and accepts waits as pending with nothing granted', async () => {
    const { creator, eventId } = await camp()
    await as(creator)('events.inviteHost', { eventId, phone: '(415) 555-0177' })
    const nina = await registerCoach('(415) 555-0177', 'Nina')
    expect(await hosts(eventId)).toEqual([{ id: expect.any(String), user: nina.userId, status: 'invited' }])
    await as(nina)('events.respondHost', { eventId, accept: true })
    expect(await hosts(eventId)).toEqual([{ id: expect.any(String), user: nina.userId, status: 'pending_host_approval' }])
    const mine = await as(nina)('events.get', { eventId }) as unknown as { myRole: string; permissions: Record<string, boolean> }
    expect(mine.myRole).toBe('pending_host_approval')
    expect(Object.values(mine.permissions).every((v) => v === false)).toBe(true)
    expect((await as(nina)('events.hosting', {}) as unknown as { events: { id: string }[] }).events.map((e) => e.id)).not.toContain(eventId)
    expect((await as(nina)('events.hosting', {}) as unknown as { invites: { id: string }[] }).invites.map((e) => e.id)).toContain(eventId)
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_pending_approval'`, [creator.userId])).toHaveLength(1)
    expect((await as(creator)('events.get', { eventId }) as unknown as { hosts: { name: string; status: string }[] }).hosts.find((h) => h.status === 'pending_host_approval')).toMatchObject({ name: 'Nina' })
  })

  it('allow grants, deny revokes', async () => {
    const { creator, eventId } = await camp()
    await as(creator)('events.inviteHost', { eventId, phone: '(415) 555-0177' })
    const nina = await registerCoach('(415) 555-0177', 'Nina')
    await as(nina)('events.respondHost', { eventId, accept: true })
    const [row] = await hosts(eventId)
    await as(creator)('events.allowHost', { eventId, hostId: row.id })
    expect(await hosts(eventId)).toEqual([{ id: row.id, user: nina.userId, status: 'accepted' }])
    const mine = await as(nina)('events.get', { eventId }) as unknown as { permissions: Record<string, boolean> }
    expect(mine.permissions).toMatchObject({ canViewSignups: true, canAttendance: true, canMessage: true })
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_approved'`, [nina.userId])).toHaveLength(1)

    await as(creator)('events.inviteHost', { eventId, phone: '(415) 555-0178' })
    const leo = await registerCoach('(415) 555-0178', 'Leo')
    await as(leo)('events.respondHost', { eventId, accept: true })
    const [pending] = (await hosts(eventId)).filter((h) => h.status === 'pending_host_approval')
    await as(creator)('events.denyHost', { eventId, hostId: pending.id })
    expect(await hosts(eventId)).toEqual([
      { id: row.id, user: nina.userId, status: 'accepted' },
      { id: pending.id, user: leo.userId, status: 'declined' },
    ])
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_denied'`, [leo.userId])).toHaveLength(1)
    const [denied] = await db.query<{ title: string; body: string; email: string; sms: string; push: string }>(
      `SELECT title, body, email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1 AND kind = 'event.host_denied'`, [leo.userId])
    expect(denied).toMatchObject({ title: 'Co-host request not approved', email: 'skipped', sms: 'skipped', push: 'pending' })
    expect(denied.body).toMatch(/^.+ didn't add you as a co-host for .+\.$/)
    await expect(as(leo)('events.get', { eventId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('an existing coach invited by userId accepts outright', async () => {
    const { creator, eventId } = await camp()
    const sam = await makeProvider('Sam')
    const invited = await as(creator)('events.inviteHost', { eventId, userId: (sam as unknown as { userId: string }).userId }) as unknown as { userId: string | null; status: string }
    expect(invited).toMatchObject({ userId: null, status: 'invited' })
    await as(sam)('events.respondHost', { eventId, accept: true })
    expect(await hosts(eventId)).toEqual([{ id: expect.any(String), user: (sam as unknown as { userId: string }).userId, status: 'accepted' }])
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_accepted'`, [creator.userId])).toHaveLength(1)
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'event.host_pending_approval'`, [creator.userId])).toHaveLength(0)
  })
})
