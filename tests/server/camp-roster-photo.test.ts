import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (12/bank C): camp roster + registration detail photos under the
// CTO ruling (A) viewer gating:
// (1) guardian/owner sees their OWN player's (+partner's) photo;
// (2) coach/host sees a student's photo ONLY with photo consent;
// (3) cross-family viewers get null (and cannot open the roster at all).

beforeEach(resetDb)

async function camp() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const detail = await as(coach)('events.create', {
    title: 'Camp', audience: 'all', methods: [], capacity: 10,
    schedule: { startDate: daysFromToday(21), endDate: daysFromToday(23), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'All days', priceCents: 0 }],
    waiverBody: null,
  } as never) as unknown as { event: { id: string } }
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id }) as unknown as {
    options: { id: string }[]; days: { id: string }[]; waiver: null
  }
  return { coach, eventId: detail.event.id, optionId: view.options[0].id }
}

describe('camp roster photos', () => {
  it('coach sees consented avatars only; partner photo follows the partner consent', async () => {
    const { coach, eventId, optionId } = await camp()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(maya)('events.register', {
      eventId, optionId, playerId: maya.playerId, photoConsent: true, waiver: null,
    })
    const nina = await makeUser('Nina Patel')
    await as(nina)('clients.join', { code: await inviteCode(coach) })
    await as(nina)('events.register', {
      eventId, optionId, playerId: nina.playerId, photoConsent: false, waiver: null,
    })
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1`, [maya.userId])
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_nina' WHERE id = $1`, [nina.userId])
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at`, [eventId])
    // Pair them (projection pin: pairing flow itself is covered elsewhere).
    await db.query(`UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1`, [rows[0].id, rows[1].id])
    await db.query(`UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1`, [rows[1].id, rows[0].id])
    const roster = await as(coach)('events.registrations', { eventId }) as unknown as {
      playerName: string; photoUrl: string | null; partnerPhotoUrl: string | null
    }[]
    const byName = Object.fromEntries(roster.map((r) => [r.playerName, r]))
    expect(byName['Maya Chen'].photoUrl).toBe('/api/photos/pho_maya')
    expect(byName['Nina Patel'].photoUrl).toBeNull()
    // Maya's partner (Nina, unconsented) → null; Nina's partner (Maya, consented) → avatar.
    expect(byName['Maya Chen'].partnerPhotoUrl).toBeNull()
    expect(byName['Nina Patel'].partnerPhotoUrl).toBe('/api/photos/pho_maya')
  })

  it('owner sees own + partner photos; cross-family viewers are rejected', async () => {
    const { coach, eventId, optionId } = await camp()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(maya)('events.register', {
      eventId, optionId, playerId: maya.playerId, photoConsent: false, waiver: null,
    })
    const dave = await makeUser('Dave Kim')
    await as(dave)('clients.join', { code: await inviteCode(coach) })
    await as(dave)('events.register', {
      eventId, optionId, playerId: dave.playerId, photoConsent: false, waiver: null,
    })
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1`, [maya.userId])
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_dave' WHERE id = $1`, [dave.userId])
    const rows = await db.query<{ id: string }>(
      `SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at`, [eventId])
    await db.query(`UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1`, [rows[0].id, rows[1].id])
    await db.query(`UPDATE event_registrations SET partner_registration_id = $2 WHERE id = $1`, [rows[1].id, rows[0].id])
    // Owner (consent false, but it is her own row + her own pairing).
    const mine = await as(maya)('events.registration', { registrationId: rows[0].id }) as unknown as {
      playerPhotoUrl: string | null; partnerPhotoUrl: string | null
    }
    expect(mine.playerPhotoUrl).toBe('/api/photos/pho_maya')
    expect(mine.partnerPhotoUrl).toBe('/api/photos/pho_dave')
    // Cross-family: no token, no relation → rejected on both surfaces.
    const zoe = await makeUser('Zoe Park')
    await as(zoe)('clients.join', { code: await inviteCode(coach) })
    // Not-found (not forbidden): the access check hides other families' sign-ups entirely.
    await expect(as(zoe)('events.registration', { registrationId: rows[0].id } as never)).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(zoe)('events.registrations', { eventId } as never)).rejects.toMatchObject({ code: 'not_found' })
  })
})
