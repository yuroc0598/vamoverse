import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { expireRegistrationHolds } from '@/server/modules/events/registrations'
import { enqueueRegistrationReminders } from '@/server/modules/events/signups'
import { tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const notes = async (userId: string, kind?: string) =>
  db.query<{ kind: string; body: string; link: string }>(`SELECT kind, body, link FROM notifications WHERE user_id = $1 ${kind ? 'AND kind = $2' : ''} ORDER BY created_at`, kind ? [userId, kind] : [userId])

async function camp(opts: { rule?: 'free' | 'pay_now' | 'external'; capacity?: number; waiver?: boolean; start?: number } = {}) {
  const coach = await makeProvider()
  if ((opts.rule ?? 'pay_now') === 'pay_now') await connectPayouts(coach)
  const start = daysFromToday(opts.start ?? 14)
  const rule = opts.rule ?? 'pay_now'
  const detail = await as(coach)('events.create', {
    title: 'Camp', audience: 'adults', methods: rule === 'free' ? [] : rule === 'pay_now' ? ['card'] : ['cash'], capacity: opts.capacity ?? 10,
    schedule: { startDate: start, endDate: daysFromToday((opts.start ?? 14) + 4), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [
      { label: 'Whole week', priceCents: rule === 'free' ? 0 : 40000 },
      { label: 'First 3 days', priceCents: rule === 'free' ? 0 : 25000, dates: [start, daysFromToday((opts.start ?? 14) + 1), daysFromToday((opts.start ?? 14) + 2)] },
    ],
    waiverBody: opts.waiver === false ? null : 'Tennis has risks.',
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { coach, eventId: detail.event.id, whole: view.options[0], first3: view.options[1], waiver: view.waiver!, days: view.days }
}

async function signUp(player: Actor, c: Awaited<ReturnType<typeof camp>>, optionId = c.whole.id, photoConsent = true) {
  return as(player)('events.register', {
    eventId: c.eventId, optionId, playerId: player.playerId, photoConsent,
    waiver: c.waiver ? { waiverId: c.waiver.id, signatureName: player.displayName, agree: true } : null,
  })
}

describe('signing up', () => {
  it('holds a pay-now spot, confirms on payment, and tells the family and every host (No photos)', async () => {
    const c = await camp()
    const sam = await makeProvider('Sam')
    await as(c.coach)('events.inviteHost', { eventId: c.eventId, userId: sam.userId })
    await as(sam)('events.respondHost', { eventId: c.eventId, accept: true })
    const maya = await makeUser('Maya')
    const signed = await signUp(maya, c, c.whole.id, false)
    expect(signed.registration).toMatchObject({ status: 'held', paymentStatus: 'due', priceCents: 40000, photoConsent: false, waiverVersion: 1 })
    expect(signed.manageUrl).toMatch(/^\/r\/reg_.+\?t=/)
    const back = new URL(signed.checkoutUrl!)
    await payCheckout(signed.checkoutUrl)
    const detail = await as(maya)('events.registration', { registrationId: signed.registration.id })
    expect(detail).toMatchObject({ access: 'owner', registration: { status: 'confirmed', paymentStatus: 'paid' }, photoConsent: false })
    expect(back.searchParams.get('id')).toBeTruthy()
    expect((await notes(maya.userId, 'event.registered'))).toHaveLength(1)
    for (const host of [c.coach, sam]) {
      const [n] = await notes(host.userId, 'event.signup')
      expect(n.body).toContain('No photos')
    }
    const pay = await db.query<{ provider_id: string; purpose: string }>(`SELECT provider_id, purpose FROM payments WHERE registration_id = $1`, [signed.registration.id])
    expect(pay).toEqual([{ provider_id: c.coach.providerId, purpose: 'event' }])
  })

  it('confirms free and pay-outside sign-ups at once (pay-outside owes)', async () => {
    for (const rule of ['free', 'external'] as const) {
      const c = await camp({ rule })
      const maya = await makeUser('Maya')
      const signed = await signUp(maya, c)
      expect(signed.registration).toMatchObject({ status: 'confirmed', paymentStatus: rule === 'free' ? 'none' : 'due' })
      expect(signed.checkoutUrl).toBeNull()
    }
  })

  it('needs the current waiver, and a verified, eligible player', async () => {
    const c = await camp({ rule: 'free' })
    const maya = await makeUser('Maya')
    await expect(as(maya)('events.register', { eventId: c.eventId, optionId: c.whole.id, playerId: maya.playerId, photoConsent: true }))
      .rejects.toMatchObject({ details: { reason: 'waiver_required' } })
    await as(c.coach)('events.setWaiver', { eventId: c.eventId, body: 'Version two.' })
    await expect(signUp(maya, c)).rejects.toMatchObject({ details: { reason: 'waiver_outdated' } })
    const kid = await as(maya)('family.addJunior', { displayName: 'Kai', birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } })
    const v2 = (await as(c.coach)('events.get', { eventId: c.eventId })).waiver!
    await expect(as(maya)('events.register', { eventId: c.eventId, optionId: c.whole.id, playerId: kid.id, photoConsent: true, waiver: { waiverId: v2.id, signatureName: 'Maya', agree: true } }))
      .rejects.toMatchObject({ details: { reason: 'audience_adults' } })
  })

  it('counts seats per day across options, waitlists when full, and moves the waitlist on cancellation', async () => {
    const c = await camp({ rule: 'free', capacity: 1 })
    const [ann, bea, cat] = [await makeUser('Ann'), await makeUser('Bea'), await makeUser('Cat')]
    expect((await signUp(ann, c, c.first3.id)).registration.status).toBe('confirmed')
    expect((await signUp(bea, c, c.whole.id)).registration.status).toBe('waitlisted')
    const catSigned = await signUp(cat, c, c.first3.id)
    expect(catSigned.registration.status).toBe('waitlisted')
    const annReg = (await as(ann)('events.mine', {}))[0]
    await as(ann)('events.cancelRegistration', { registrationId: annReg.id })
    const mine = async (a: Actor) => (await as(a)('events.mine', {}))[0]?.status
    expect(await mine(bea)).toBe('confirmed')
    expect(await mine(cat)).toBe('waitlisted')
    expect(await notes(bea.userId, 'event.waitlist_confirmed')).toHaveLength(1)
  })

  it('offers freed pay-now spots and releases them when the offer runs out', async () => {
    const c = await camp({ capacity: 1 })
    const [ann, bea] = [await makeUser('Ann'), await makeUser('Bea')]
    const a = await signUp(ann, c)
    await payCheckout(a.checkoutUrl)
    const b = await signUp(bea, c)
    expect(b.registration.status).toBe('waitlisted')
    await as(ann)('events.cancelRegistration', { registrationId: a.registration.id })
    expect((await as(bea)('events.registration', { registrationId: b.registration.id })).registration.status).toBe('offered')
    await db.query(`UPDATE event_registrations SET offer_expires_at = now() - interval '1 minute' WHERE id = $1`, [b.registration.id])
    await expireRegistrationHolds(db, tx)
    expect((await as(bea)('events.registration', { registrationId: b.registration.id })).registration.status).toBe('expired')
  })

  it('locks the early-bird price at sign-up', async () => {
    const coach = await makeProvider()
    await connectPayouts(coach)
    const d = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['card'], capacity: 5,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All', priceCents: 30000, earlyPriceCents: 25000, earlyUntil: daysFromToday(3) }],
    } as never)
    await as(coach)('events.publish', { eventId: d.event.id })
    const maya = await makeUser('Maya')
    const signed = await as(maya)('events.register', { eventId: d.event.id, optionId: d.options[0].id, playerId: maya.playerId, photoConsent: true })
    expect(signed.registration.priceCents).toBe(25000)
  })
})

describe('cancelling and refunds (D8, D9)', () => {
  it('refunds in full early, by the late percentage later', async () => {
    const early = await camp({ start: 20 })
    const maya = await makeUser('Maya')
    const a = await signUp(maya, early)
    await payCheckout(a.checkoutUrl)
    expect((await as(maya)('events.registration', { registrationId: a.registration.id })).cancelTerms).toMatchObject({ refundCents: 40000 })
    expect((await as(maya)('events.cancelRegistration', { registrationId: a.registration.id })).summary).toBe('Full refund: $412.26 back to your card.')
    const late = await camp({ start: 3 })
    const bea = await makeUser('Bea')
    const b = await signUp(bea, late)
    await payCheckout(b.checkoutUrl)
    expect((await as(bea)('events.cancelRegistration', { registrationId: b.registration.id })).summary).toBe('Late cancellation: $200 back (50%). The card fee isn’t given back.')
    const refunds = await db.query<{ refunded_cents: number }>(`SELECT refunded_cents FROM payments WHERE registration_id IN ($1, $2) ORDER BY refunded_cents DESC`, [a.registration.id, b.registration.id])
    expect(refunds.map((r) => r.refunded_cents)).toEqual([40000, 20000])
  })

  it('returns the processing fee only when the organizer’s side refunds (P4)', async () => {
    const c = await camp()
    const [maya, bea] = [await makeUser('Maya'), await makeUser('Bea')]
    const a = await signUp(maya, c)
    const b = await signUp(bea, c)
    await payCheckout(a.checkoutUrl)
    await payCheckout(b.checkoutUrl)
    await as(c.coach)('events.removeRegistration', { registrationId: a.registration.id, refund: 'full' })
    await as(c.coach)('events.removeRegistration', { registrationId: b.registration.id, refund: 'policy' })
    const rows = await db.query<{ registration_id: string; refunded_cents: number; processing_fee_cents: number; fee_refunded_cents: number }>(
      `SELECT registration_id, refunded_cents, processing_fee_cents, fee_refunded_cents FROM payments WHERE registration_id IN ($1, $2)`, [a.registration.id, b.registration.id])
    const of = (id: string) => rows.find((r) => r.registration_id === id)!
    expect(of(a.registration.id)).toMatchObject({ refunded_cents: 40000, processing_fee_cents: 1226, fee_refunded_cents: 1226 })
    expect(of(b.registration.id)).toMatchObject({ refunded_cents: 40000, fee_refunded_cents: 1226 })
  })

  it('keeps the processing fee on a partial policy refund (50%), and shows one Full refund button at 100%', async () => {
    const late = await camp({ start: 3 })
    const maya = await makeUser('Maya')
    const a = await signUp(maya, late)
    await payCheckout(a.checkoutUrl)
    const [row] = await as(late.coach)('events.registrations', { eventId: late.eventId })
    expect(row.refundOptions).toEqual({ full: 'Full refund: $412.26 back to their card', policy: 'Per policy (50%): $200 back to their card', none: 'No refund' })
    await as(late.coach)('events.removeRegistration', { registrationId: a.registration.id, refund: 'policy' })
    const [p] = await db.query<{ refunded_cents: number; fee_refunded_cents: number }>(`SELECT refunded_cents, fee_refunded_cents FROM payments WHERE registration_id = $1`, [a.registration.id])
    expect(p).toMatchObject({ refunded_cents: 20000, fee_refunded_cents: 0 })
    const early = await camp()
    const bea = await makeUser('Bea')
    const b = await signUp(bea, early)
    await payCheckout(b.checkoutUrl)
    const [bRow] = await as(early.coach)('events.registrations', { eventId: early.eventId })
    expect(bRow.refundOptions).toEqual({ full: 'Full refund: $412.26 back to their card', policy: null, none: 'No refund' })
    const done = await as(early.coach)('events.removeRegistration', { registrationId: b.registration.id, refund: 'full' })
    expect(done.refundedCents).toBe(41226)
  })

  it('cancels a day pro rata: card payers get the share back, pay-outside owe less', async () => {
    const card = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, card, card.first3.id)
    await payCheckout(a.checkoutUrl)
    const res = await as(card.coach)('events.cancelDay', { eventId: card.eventId, dayId: card.days[0].id, reason: 'Rain' })
    expect(res).toMatchObject({ notified: 1, refundedCents: 8592, owedReducedCents: 0, summary: 'Day cancelled; 1 told. Back to cards: $85.92.' })
    expect((await notes(maya.userId, 'event.day_cancelled'))[0].body).toContain('$85.92 is on its way back to you.')
    const cash = await camp({ rule: 'external' })
    const bea = await makeUser('Bea')
    const b = await signUp(bea, cash)
    const res2 = await as(cash.coach)('events.cancelDay', { eventId: cash.eventId, dayId: cash.days[1].id, reason: null })
    expect(res2).toMatchObject({ owedReducedCents: 8000 })
    expect((await as(bea)('events.registration', { registrationId: b.registration.id })).balanceDueCents).toBe(32000)
  })

  it('tells a family who paid outside the app, and the organizer, what goes back after a cancelled day or a switch (N2)', async () => {
    const c = await camp({ rule: 'external' })
    const bea = await makeUser('Bea')
    const b = await signUp(bea, c)
    await as(c.coach)('events.markPaid', { registrationId: b.registration.id })
    expect((await as(bea)('events.registration', { registrationId: b.registration.id })).cancelTerms?.summary).toMatch(/^Full refund\. Coach will send your \$400 back( by Venmo| by Zelle| in cash)?\.$/)
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[4].id, reason: null })
    expect((await notes(bea.userId, 'event.day_cancelled'))[0].body).toContain('Coach will send your $80 back')
    const [told] = await notes(c.coach.userId, 'event.money_back')
    expect(told.body).toContain('Send them $80 back')
    const paid = async () => (await db.query<{ p: number; s: string }>(`SELECT paid_external_cents AS p, payment_status AS s FROM event_registrations WHERE id = $1`, [b.registration.id]))[0]
    expect(await paid()).toEqual({ p: 32000, s: 'paid_external' })
    await as(c.coach)('events.moveRegistration', { registrationId: b.registration.id, toOptionId: c.first3.id, refund: 'full' })
    expect((await notes(bea.userId, 'event.moved'))[0].body).toMatch(/^[^.]+\. Coach will send your \$320 back( by Venmo| by Zelle| in cash)?\. \$250 to pay for First 3 days in cash\.$/)
    expect(await notes(c.coach.userId, 'event.money_back')).toHaveLength(2)
  })

  it('doesn’t charge an unpaid hold for a cancelled day, even on the old checkout; dates read like the app', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const held = await signUp(maya, c, c.first3.id)
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[0].id, reason: 'Rain' })
    const after = await as(maya)('events.registration', { registrationId: held.registration.id })
    expect(after.registration).toMatchObject({ status: 'held', priceCents: 16667 })
    const [n] = await notes(maya.userId, 'event.day_cancelled')
    expect(n.body).toContain('The price is now $166.67.')
    expect(`${n.body}`).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    await payCheckout(held.checkoutUrl)
    const pay = await db.query<{ amount_cents: number; refund_requested_cents: number }>(`SELECT amount_cents, refund_requested_cents FROM payments WHERE registration_id = $1`, [held.registration.id])
    expect(pay).toEqual([{ amount_cents: 25000, refund_requested_cents: 8333 }])
    expect((await as(maya)('events.registration', { registrationId: held.registration.id })).registration.status).toBe('confirmed')
    const opt = (await as(null)('events.view', { eventId: c.eventId })).options.find((o) => o.id === c.first3.id)!
    expect(opt.currentPriceCents).toBe(16667)
  })

  it('cancels the whole event with full refunds and tells everyone', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c)
    await payCheckout(a.checkoutUrl)
    const res = await as(c.coach)('events.cancel', { eventId: c.eventId, reason: 'Courts closed' })
    expect(res).toMatchObject({ notified: 1, refundedCents: 41226, summary: 'Event cancelled; 1 told. Back to cards: $412.26.' })
    expect((await as(maya)('events.registration', { registrationId: a.registration.id })).registration).toMatchObject({ status: 'cancelled', paymentStatus: 'refunded' })
    expect((await notes(maya.userId, 'event.cancelled'))[0].body).toContain('Courts closed')
  })
})

describe('organizer-only money and co-host actions (D2)', () => {
  async function withCohost() {
    const c = await camp({ rule: 'external' })
    const sam = await makeProvider('Sam')
    await as(c.coach)('events.inviteHost', { eventId: c.eventId, userId: sam.userId })
    await as(sam)('events.respondHost', { eventId: c.eventId, accept: true })
    const maya = await makeUser('Maya')
    const signed = await signUp(maya, c, c.first3.id)
    return { ...c, sam, maya, regId: signed.registration.id }
  }

  it('keeps money actions with the creator', async () => {
    const c = await withCohost()
    for (const [name, input] of [['events.markPaid', {}], ['events.waive', {}], ['events.removeRegistration', { refund: 'full' }]] as const) {
      await expect(as(c.sam)(name, { registrationId: c.regId, ...input } as never), name).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    }
    await expect(as(c.sam)('events.cancelDay', { eventId: c.eventId, dayId: c.days[0].id })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await expect(as(c.sam)('events.cancel', { eventId: c.eventId })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    await as(c.coach)('events.markPaid', { registrationId: c.regId })
    expect((await as(c.maya)('events.registration', { registrationId: c.regId })).registration.paymentStatus).toBe('paid_external')
  })

  it('lets only the organizer switch, since a switch cancels the spot and its refund', async () => {
    const c = await withCohost()
    const targets = (await as(c.sam)('events.moveTargets', { registrationId: c.regId })).targets
    expect(targets.find((t) => t.optionId === c.whole.id)).toMatchObject({ allowed: false, reason: 'organizer_only', refundChoice: false, refundOptions: null })
    expect(targets.find((t) => t.optionId === c.first3.id)).toMatchObject({ allowed: false, reason: 'same_option' })
    expect((await as(c.sam)('events.registrations', { eventId: c.eventId }))[0].actions.move).toBe(false)
    await expect(as(c.sam)('events.moveRegistration', { registrationId: c.regId, toOptionId: c.whole.id })).rejects.toMatchObject({ details: { reason: 'organizer_only' } })
    const [target] = (await as(c.coach)('events.moveTargets', { registrationId: c.regId })).targets.filter((t) => t.optionId === c.whole.id)
    expect(target).toMatchObject({ allowed: true, refundChoice: false, confirm: 'Maya’s First 3 days spot is cancelled. Nothing was paid for First 3 days, so there’s nothing to refund. Then Maya pays $400 for Whole week.' })
    const moved = await as(c.coach)('events.moveRegistration', { registrationId: c.regId, toOptionId: c.whole.id })
    expect(moved).toMatchObject({ refundedCents: 0, summary: 'Maya moved to Whole week. Maya was told and asked to pay $400.', registration: { optionLabel: 'Whole week', owedCents: 40000, payMethod: 'cash', status: 'confirmed' } })
    expect(moved.registration.registrationId).not.toBe(c.regId)
    const [told] = await notes(c.maya.userId, 'event.moved')
    expect(told.link).toContain(moved.registration.registrationId)
    const old = await as(c.maya)('events.registration', { registrationId: c.regId })
    expect(old).toMatchObject({ registration: { status: 'cancelled' }, movedTo: { registrationId: moved.registration.registrationId, optionLabel: 'Whole week' } })
  })

  it('only withdraws match entries', async () => {
    const c = await withCohost()
    await expect(as(c.sam)('events.withdraw', { registrationId: c.regId })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('the sign-up list (D44, D51)', () => {
  it('shows hosts no phone numbers or emails, marks no-photos, exports a contact-free CSV, and takes attendance', async () => {
    const c = await camp({ rule: 'external' })
    const maya = await makeUser('Maya')
    await signUp(maya, c, c.whole.id, false)
    const rows = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(rows[0]).toMatchObject({ playerName: 'Maya', noPhotos: true, bookerName: 'Maya', owedCents: 40000, tier: 'intermediate',
      actions: { markPaid: true, waive: true, remind: true, remove: true, move: true, withdraw: false, attendance: true, message: true } })
    expect(JSON.stringify(rows)).not.toMatch(/@example\.com|\+1415/)
    const { csv, filename } = await as(c.coach)('events.registrationsCsv', { eventId: c.eventId })
    expect(filename).toBe('camp-signups.csv')
    expect(csv.split('\r\n')[0]).toContain('No photos')
    expect(csv).not.toMatch(/@example\.com|\+1415/)
    expect(csv.split('\r\n')[1]).toContain(',Yes,')
    await as(c.coach)('events.markAttendance', { registrationId: rows[0].registrationId, dayId: c.days[0].id, status: 'present' })
    const sheet = await as(c.coach)('events.attendance', { eventId: c.eventId, dayId: c.days[0].id })
    expect(sheet.rows).toEqual([expect.objectContaining({ playerName: 'Maya', noPhotos: true, status: 'present' })])
  })

  it('opens a sign-up only for its family or hosts; another account with the link is told', async () => {
    const c = await camp({ rule: 'free' })
    const maya = await makeUser('Maya')
    const signed = await signUp(maya, c)
    const token = new URL(`http://x${signed.manageUrl}`).searchParams.get('t')
    expect((await as(c.coach)('events.registration', { registrationId: signed.registration.id })).access).toBe('host')
    const other = await makeUser('Other')
    await expect(as(other)('events.registration', { registrationId: signed.registration.id, token })).rejects.toMatchObject({ details: { reason: 'booking_other_account' } })
    await expect(as(other)('events.registration', { registrationId: signed.registration.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(null)('events.registration', { registrationId: signed.registration.id })).rejects.toMatchObject({ code: 'unauthorized' })
  })
})

describe('money owed on pay-outside sign-ups (R3, D29)', () => {
  it('lists them on Money, lets the creator remind, and reminds automatically from the last day', async () => {
    const c = await camp({ rule: 'external', start: 1 })
    const maya = await makeUser('Maya')
    const signed = await signUp(maya, c)
    const money = await as(c.coach)('money.summary', {})
    expect(money.owedEvents).toEqual([expect.objectContaining({ registrationId: signed.registration.id, amountCents: 40000, canRemind: true })])
    expect(money.owedCents).toBe(40000)
    await as(c.coach)('money.remind', { registrationId: signed.registration.id })
    await expect(as(c.coach)('money.remind', { registrationId: signed.registration.id })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days', date = date - 7 WHERE event_id = $1`, [c.eventId])
    await db.query(`UPDATE payment_reminders SET sent_at = now() - interval '5 days'`)
    const lastEnd = (await db.query<{ e: Date }>(`SELECT max(ends_at) AS e FROM event_days WHERE event_id = $1`, [c.eventId]))[0].e
    const tz = 'America/Los_Angeles'
    const { reminderTime } = await import('@/server/modules/bookings/owed')
    expect(await enqueueRegistrationReminders(db, new Date(reminderTime(lastEnd, tz, 0).getTime() + 60_000))).toBe(1)
    expect((await notes(maya.userId, 'payment.reminder')).length).toBe(2)
  })
})

describe('messaging (R6: in the app, no phone numbers)', () => {
  it('keeps the camp chat after the camp is cancelled', async () => {
    const c = await camp({ rule: 'free' })
    const maya = await makeUser('Maya')
    await signUp(maya, c)
    const { threadId } = await as(c.coach)('messages.start', { eventId: c.eventId })
    await as(c.coach)('events.cancel', { eventId: c.eventId, reason: 'Courts closed' })
    await as(c.coach)('messages.send', { threadId, body: 'We’ll run it again in spring.' })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['We’ll run it again in spring.'])
  })

  it('runs an adult camp’s group chat for everyone signed up, and a family’s private chat is their 1:1 with the coach', async () => {
    const c = await camp({ rule: 'free' })
    const sam = await makeProvider('Sam')
    await as(c.coach)('events.inviteHost', { eventId: c.eventId, userId: sam.userId })
    await as(sam)('events.respondHost', { eventId: c.eventId, accept: true })
    const maya = await makeUser('Maya')
    const signed = await signUp(maya, c)
    const { threadId } = await as(c.coach)('messages.start', { eventId: c.eventId })
    await as(c.coach)('messages.send', { threadId, body: 'See you Monday!' })
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)).toMatchObject({ kind: 'event', title: 'Camp' })
    expect(await notes(maya.userId, 'message.new')).toHaveLength(1)
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ mode: 'chat', replyPrivately: null })
    await as(maya)('messages.send', { threadId, body: 'Thanks!' })
    const family = await as(c.coach)('messages.start', { registrationId: signed.registration.id })
    await as(c.coach)('messages.send', { threadId: family.threadId, body: 'Hi Maya' })
    expect(family.threadId).toBe((await as(maya)('messages.start', { providerId: c.coach.providerId })).threadId)
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === family.threadId)).toMatchObject({ kind: 'direct', title: c.coach.displayName })
    expect((await as(c.coach)('messages.threads', {})).find((t) => t.id === family.threadId)).toMatchObject({ title: 'Maya' })
    await expect(as(maya)('messages.start', { eventId: c.eventId })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('location changes (Q11)', () => {
  it('tell everyone signed up when the place changes, not when the title changes', async () => {
    const c = await camp({ rule: 'free' })
    const maya = await makeUser('Maya')
    await signUp(maya, c)
    await as(c.coach)('events.update', { eventId: c.eventId, title: 'Camp 2' })
    expect(await notes(maya.userId, 'event.location_changed')).toHaveLength(0)
    const res = await as(c.coach)('events.update', { eventId: c.eventId, locationName: 'Mission Courts' })
    expect(res.notified).toBe(1)
    expect((await notes(maya.userId, 'event.location_changed'))[0].body).toBe('Now at Mission Courts.')
  })
})

describe('accounts and events (D5)', () => {
  it('won’t delete an organizer with open sign-ups', async () => {
    const c = await camp({ rule: 'free' })
    await signUp(await makeUser('Maya'), c)
    await expect(as(c.coach as ProviderActor)('account.delete', { confirm: 'DELETE' })).rejects.toMatchObject({ code: 'conflict' })
  })
})

describe('money follows the price (review #2, #3, #4)', () => {
  const paymentsOf = (id: string) => db.query<{ amount_cents: number; refund_requested_cents: number; status: string }>(
    `SELECT amount_cents, refund_requested_cents, status FROM payments WHERE registration_id = $1 ORDER BY created_at`, [id])

  it('a switch refunds the old spot by the choice and charges the new one in full', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c, c.first3.id)
    await payCheckout(a.checkoutUrl)
    const [target] = (await as(c.coach)('events.moveTargets', { registrationId: a.registration.id })).targets.filter((t) => t.optionId === c.whole.id)
    expect(target).toMatchObject({ refundChoice: true, refundOptions: { full: 'Full refund: $257.78 back to their card', policy: null, none: 'No refund' }, confirm: 'Maya’s First 3 days spot is cancelled. Then Maya pays $400 for Whole week.' })
    await expect(as(c.coach)('events.moveRegistration', { registrationId: a.registration.id, toOptionId: c.whole.id })).rejects.toMatchObject({ details: { reason: 'refund_required' } })
    const moved = await as(c.coach)('events.moveRegistration', { registrationId: a.registration.id, toOptionId: c.whole.id, refund: 'policy' })
    expect(moved).toMatchObject({ refundedCents: 25778, summary: 'Maya moved to Whole week. $257.78 refunded to their card. Maya was told and asked to pay $400.' })
    expect((await paymentsOf(a.registration.id))[0]).toMatchObject({ amount_cents: 25000, refund_requested_cents: 25000 })
    const fresh = await as(maya)('events.registration', { registrationId: moved.registration.registrationId })
    expect(fresh).toMatchObject({ balanceDueCents: 40000, canPayBalance: true, payByCard: { amountCents: 40000 } })
    expect((await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.moved'`, [maya.userId]))[0]).toMatchObject({ title: 'Coach moved Maya from First 3 days to Whole week.', body: 'Camp. $257.78 is on its way back to you. $400 to pay for Whole week.' })
  })

  it('only a confirmed sign-up can switch', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c, c.first3.id)
    await expect(as(c.coach)('events.moveTargets', { registrationId: a.registration.id })).rejects.toMatchObject({ details: { reason: 'not_confirmed' } })
    await expect(as(c.coach)('events.moveRegistration', { registrationId: a.registration.id, toOptionId: c.whole.id })).rejects.toMatchObject({ details: { reason: 'not_confirmed' } })
    expect((await paymentsOf(a.registration.id)).map((p) => p.status)).toEqual(['pending'])
  })

  it('a repeated or concurrent switch cancels once, refunds once and signs up once', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c, c.first3.id)
    await payCheckout(a.checkoutUrl)
    const input = { registrationId: a.registration.id, toOptionId: c.whole.id, refund: 'full' as const }
    const [x, y] = await Promise.all([as(c.coach)('events.moveRegistration', input), as(c.coach)('events.moveRegistration', input)])
    const z = await as(c.coach)('events.moveRegistration', input)
    expect(y).toEqual(x)
    expect(z).toMatchObject({ refundedCents: x.refundedCents, summary: x.summary, registration: { registrationId: x.registration.registrationId } })
    expect((await db.query(`SELECT 1 FROM event_registrations WHERE player_id = $1`, [maya.playerId])).length).toBe(2)
    expect((await paymentsOf(a.registration.id))[0]).toMatchObject({ refund_requested_cents: 25000 })
    expect(await notes(maya.userId, 'event.moved')).toHaveLength(1)
    await expect(as(c.coach)('events.moveRegistration', { ...input, toOptionId: c.first3.id })).rejects.toMatchObject({ details: { reason: 'not_confirmed' } })
  })

  it('splits a cancelled day over the days still on, and lowers the price for everyone', async () => {
    const c = await camp()
    const [maya, bea] = [await makeUser('Maya'), await makeUser('Bea')]
    const held = await signUp(maya, c)
    const paid = await signUp(bea, c)
    await payCheckout(paid.checkoutUrl)
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[0].id, reason: 'Rain' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[1].id, reason: 'Rain' })
    const prices = await db.query<{ id: string; price_cents: number }>(`SELECT id, price_cents FROM event_registrations WHERE id IN ($1, $2)`, [held.registration.id, paid.registration.id])
    expect(prices.map((p) => p.price_cents)).toEqual([24000, 24000])
    expect((await paymentsOf(paid.registration.id))[0].refund_requested_cents).toBe(16000)
    expect((await as(bea)('events.registration', { registrationId: paid.registration.id })).cancelTerms).toMatchObject({ refundCents: 24000 })
  })
})

describe('fields the app needs (ios review #18, #20)', () => {
  it('says which days can still be cancelled, and the event’s time zone on attendance', async () => {
    const c = await camp()
    await db.query(`UPDATE event_days SET starts_at = now() - interval '1 hour' WHERE id = $1`, [c.days[0].id])
    const view = await as(c.coach)('events.get', { eventId: c.eventId })
    expect(view.days.map((d) => d.canCancel)).toEqual([false, true, true, true, true])
    expect((await as(c.coach)('events.attendance', { eventId: c.eventId, dayId: c.days[1].id })).timezone).toBe('America/Los_Angeles')
  })
})

describe('what is owed is always price minus money received (review follow-ups B, C)', () => {
  const state = async (id: string) => (await db.query<{ status: string; payment_status: string; price_cents: number; balance_due_cents: number | null }>(
    `SELECT status, payment_status, price_cents, balance_due_cents FROM event_registrations WHERE id = $1`, [id]))[0]

  it('cash marked paid stays paid when a day is cancelled; a switch charges the new option in full', async () => {
    const c = await camp({ rule: 'external' })
    const [maya, bea] = [await makeUser('Maya'), await makeUser('Bea')]
    const a = await signUp(maya, c)
    const b = await signUp(bea, c, c.first3.id)
    await as(c.coach)('events.markPaid', { registrationId: a.registration.id })
    await as(c.coach)('events.markPaid', { registrationId: b.registration.id })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: 'Rain' })
    expect(await state(a.registration.id)).toMatchObject({ payment_status: 'paid_external', price_cents: 32000, balance_due_cents: null })
    const moved = await as(c.coach)('events.moveRegistration', { registrationId: b.registration.id, toOptionId: c.whole.id, refund: 'none' })
    expect(await state(b.registration.id)).toMatchObject({ status: 'cancelled', payment_status: 'paid_external' })
    expect(await state(moved.registration.registrationId)).toMatchObject({ status: 'confirmed', payment_status: 'due', balance_due_cents: null })
    expect(moved.registration.owedCents).toBe(moved.registration.priceCents)
  })

  it('a waived sign-up stays waived when the price changes', async () => {
    const c = await camp({ rule: 'external' })
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c)
    await as(c.coach)('events.waive', { registrationId: a.registration.id })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[0].id, reason: 'Rain' })
    expect(await state(a.registration.id)).toMatchObject({ payment_status: 'waived', price_cents: 32000 })
  })
})

describe('coach retest fixes', () => {
  it('drops the early-bird price with a cancelled day, and the switch list shows the same seats as the event', async () => {
    const coach = await makeProvider()
    await connectPayouts(coach)
    const start = daysFromToday(14)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['card'], capacity: 10,
      schedule: { startDate: start, endDate: daysFromToday(18), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [
        { label: 'Whole week', priceCents: 40000, earlyPriceCents: 37500, earlyUntil: daysFromToday(7) },
        { label: 'First 3 days', priceCents: 25000, dates: [start, daysFromToday(15), daysFromToday(16)] },
      ],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    let view = await as(coach)('events.get', { eventId: created.event.id })
    await as(coach)('events.cancelDay', { eventId: created.event.id, dayId: view.days[4].id, reason: null })
    view = await as(coach)('events.get', { eventId: created.event.id })
    const { shortDate } = await import('@/lib/events-format')
    expect(view.options[0]).toMatchObject({ currentPriceCents: 30000, priceText: `$300 early bird until ${shortDate(daysFromToday(7))} (then $320)` })
    expect(view.options[1].priceText).toBe('$250')
    const maya = await makeUser('Maya')
    const signed = await as(maya)('events.register', { eventId: created.event.id, optionId: view.options[1].id, playerId: maya.playerId, photoConsent: true })
    await payCheckout(signed.checkoutUrl)
    view = await as(coach)('events.get', { eventId: created.event.id })
    const { targets } = await as(coach)('events.moveTargets', { registrationId: signed.registration.id })
    expect(targets.find((t) => t.optionId === view.options[0].id)?.seatsLeft).toBe(view.options[0].seatsLeft)
  })

  it('lists closed sign-ups last, flagged, with no calendar link', async () => {
    const c = await camp({ rule: 'external' })
    const [ann, bo] = [await makeUser('Ann'), await makeUser('Bo')]
    const a = await signUp(ann, c)
    await signUp(bo, c)
    await as(c.coach)('events.removeRegistration', { registrationId: a.registration.id, refund: 'none' })
    const rows = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(rows.map((r) => [r.playerName, r.closed])).toEqual([['Bo', false], ['Ann', true]])
    expect((await as(ann)('events.registration', { registrationId: a.registration.id })).calendarUrl).toBeNull()
  })
})

describe('cancel-day preview (round 3)', () => {
  it('writes nothing and runs no effects: no notifications, no refund rows, the day stays on', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c)
    await payCheckout(a.checkoutUrl)
    const count = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    const refunds = async () => db.query<{ r: number; f: number }>(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE registration_id = $1`, [a.registration.id])
    const before = { notes: await count(), refunds: await refunds() }
    const preview = await as(c.coach)('events.cancelDayPreview', { eventId: c.eventId, dayId: c.days[4].id })
    expect(preview).toMatchObject({ notified: 1, refundedCents: 8245, directRefunds: [], summary: 'Back to cards: $82.45.' })
    expect(await count()).toBe(before.notes)
    expect(await refunds()).toEqual(before.refunds)
    expect((await as(c.coach)('events.get', { eventId: c.eventId })).days[4].status).toBe('scheduled')
    await expect(as(c.coach)('events.cancelDayPreview', { eventId: c.eventId, dayId: 'evd_missing' })).rejects.toMatchObject({ code: 'not_found' })
    expect(await count()).toBe(before.notes)
  })
})

describe('the refunded figure on the sign-up screen', () => {
  it('includes the processing fee that went back with a full refund', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c)
    await payCheckout(a.checkoutUrl)
    await as(c.coach)('events.removeRegistration', { registrationId: a.registration.id, refund: 'full' })
    expect((await as(maya)('events.registration', { registrationId: a.registration.id })).refundedCents).toBe(41226)
  })
})

describe('family money lines (final retest)', () => {
  it('shows what was paid with the fee, and every refund including the fee, also after the event is cancelled', async () => {
    const c = await camp()
    const maya = await makeUser('Maya')
    const a = await signUp(maya, c)
    await payCheckout(a.checkoutUrl)
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[4].id, reason: null })
    expect(await as(maya)('events.registration', { registrationId: a.registration.id })).toMatchObject({ paidCents: 41226, refundedCents: 8245 })
    await as(c.coach)('events.cancel', { eventId: c.eventId, reason: null })
    expect(await as(maya)('events.registration', { registrationId: a.registration.id })).toMatchObject({ paidCents: 41226, refundedCents: 41226 })
  })
})
