import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

// Business Dec 1; camp Dec 20–24 (5 days, $400/week → $80/day share),
// inside the 7-day full-refund window.
const DEC1 = '2026-12-01T00:25:00Z'

function clock(now: string) {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function paidWeek() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  const detail = await as(coach)('events.create', {
    title: 'Camp', audience: 'adults', methods: ['card'], capacity: 10,
    schedule: { startDate: '2026-12-20', endDate: '2026-12-24', startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole week', priceCents: 40000 }],
    waiverBody: 'Tennis has risks.',
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id }) as unknown as { options: { id: string }[]; waiver: { id: string }; days: { id: string }[] }
  const maya = await makeUser('Maya Chen')
  const signed = await as(maya)('events.register', {
    eventId: detail.event.id, optionId: view.options[0].id, playerId: maya.playerId, photoConsent: true,
    waiver: { waiverId: view.waiver.id, signatureName: maya.displayName, agree: true },
  }) as unknown as { registration: { id: string }; checkoutUrl: string }
  await payCheckout(signed.checkoutUrl)
  return { coach, maya, registrationId: signed.registration.id, dayIds: view.days.map((d) => d.id) }
}

describe('per-day camp cancel follows the business clock', () => {
  it('preview then commit: one day cancelled, $80 share refunded in full, 4 days stay', async () => {
    clock(DEC1)
    const { maya, registrationId, dayIds } = await paidWeek()
    const preview = await as(maya)('events.cancelSignupDayPreview', { registrationId, dayId: dayIds[0] }) as unknown as {
      shareCents: number; feeKeptCents: number; refundedCents: number; priceAfterCents: number; remainingDays: number; wholeCancelled: boolean; rule: string
    }
    expect(preview).toMatchObject({ shareCents: 8000, feeKeptCents: 0, remainingDays: 4, wholeCancelled: false, rule: 'Free cancellation.' })
    const done = await as(maya)('events.cancelSignupDay', { registrationId, dayId: dayIds[0] }) as unknown as {
      refundedCents: number; priceAfterCents: number; remainingDays: number; summary: string
    }
    expect(done.refundedCents).toBeGreaterThanOrEqual(8000) // share + its card-fee passthrough
    expect(done.priceAfterCents).toBe(32000)
    expect(done.remainingDays).toBe(4)
    expect(done.summary).toMatch(/cancelled/i)
    const [row] = await db.query<{ status: string; price: number; days: string[] }>(
      `SELECT status, price_cents AS price, day_ids AS days FROM event_registrations WHERE id = $1`, [registrationId])
    expect(row.status).toBe('confirmed')
    expect(row.price).toBe(32000)
    expect(row.days).toHaveLength(4)
    expect(row.days).not.toContain(dayIds[0])
  })

  it('cancelling the last remaining day cancels the whole signup', async () => {
    clock(DEC1)
    const { maya, registrationId, dayIds } = await paidWeek()
    for (const dayId of dayIds.slice(0, 4)) await as(maya)('events.cancelSignupDay', { registrationId, dayId })
    const last = await as(maya)('events.cancelSignupDay', { registrationId, dayId: dayIds[4] }) as unknown as { wholeCancelled: boolean }
    expect(last.wholeCancelled).toBe(true)
    const [row] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [registrationId])
    expect(row.status).toBe('cancelled')
  })
})
