import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (8/bank A): attendance rows carry photoUrl (coach-visible avatar,
// null on photo-consent opt-out). Privacy: same COACH_PHOTO_SQL gating as the
// client list — no photo without an active client row.

beforeEach(resetDb)

describe('attendance photoUrl', () => {
  it('serves the avatar with consent, null without', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: daysFromToday(21), endDate: daysFromToday(23), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'All days', priceCents: 0 }],
      waiverBody: null,
    } as never) as unknown as { event: { id: string } }
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id }) as unknown as {
      options: { id: string }[]; days: { id: string }[]; waiver: null
    }
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(maya)('events.register', {
      eventId: detail.event.id, optionId: view.options[0].id, playerId: maya.playerId, photoConsent: true, waiver: null,
    })
    const nina = await makeUser('Nina Patel')
    await as(nina)('clients.join', { code: await inviteCode(coach) })
    await as(nina)('events.register', {
      eventId: detail.event.id, optionId: view.options[0].id, playerId: nina.playerId, photoConsent: false, waiver: null,
    })
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1`, [maya.userId])
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_nina' WHERE id = $1`, [nina.userId])
    const sheet = await as(coach)('events.attendance', { eventId: detail.event.id, dayId: view.days[0].id }) as unknown as {
      rows: { playerName: string; photoUrl: string | null; noPhotos: boolean }[]
    }
    const byName = Object.fromEntries(sheet.rows.map((r) => [r.playerName, r]))
    expect(byName['Maya Chen'].photoUrl).toBe('/api/photos/pho_maya')
    expect(byName['Nina Patel'].photoUrl).toBeNull()
    expect(byName['Nina Patel'].noPhotos).toBe(true)
  })

  it('serves the junior avatar from the players row', async () => {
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
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-01', guardianConsent: true }) as unknown as { id: string })
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    await as(dave)('events.register', {
      eventId: detail.event.id, optionId: view.options[0].id, playerId: leo.id, photoConsent: true, waiver: null,
    })
    await db.query(`UPDATE players SET avatar_url = '/api/photos/pho_leo' WHERE id = $1`, [leo.id])
    const sheet = await as(coach)('events.attendance', { eventId: detail.event.id, dayId: view.days[0].id }) as unknown as {
      rows: { playerName: string; photoUrl: string | null; junior: boolean }[]
    }
    const row = sheet.rows.find((r) => r.playerName === 'Leo Kim')
    expect(row?.junior).toBe(true)
    expect(row?.photoUrl).toBe('/api/photos/pho_leo')
  })
})
