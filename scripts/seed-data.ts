import { addDays, daysFromToday, DEFAULT_TIME_ZONE, weekdayOf, zonedToUtc } from '../src/lib/time'
import { runAs } from '../src/server/commands/run'
import type { ProviderActor } from '../src/server/commands/define'
import { devPaymentsEnabled, emailMode, paymentsMode, pushMode, smsMode } from '../src/server/config'
import { assertSelfPlayEnv } from './fixture-guard'
import { db, tx } from '../src/server/db'
import { newId } from '../src/server/ids'
import { PLAYERS_COPY } from '../src/lib/format'
import { canSee } from '../src/server/modules/discovery/players'
import { ensureActor, loadActor, type Actor } from '../src/server/modules/users/accounts'
import { claimUsername, setUsername } from '../src/server/modules/users/usernames'
import { mentionRef } from '../src/server/modules/messaging/mentions'
import { postSystemMessage } from '../src/server/modules/messaging/system'
import { simulate } from '../src/server/modules/payments/simulator'
import { DEV_PASSWORD, devPrepare } from '../src/server/modules/users/auth'
import type { LevelInput } from '../src/server/modules/users/players'

const inDays = (n: number) => daysFromToday(n)

const born = (years: number, daysMore: number) => {
  const d = new Date()
  d.setUTCFullYear(d.getUTCFullYear() - years)
  d.setUTCDate(d.getUTCDate() - daysMore)
  return d.toISOString().slice(0, 10)
}

function localSlot(hoursAhead: number): { date: string; time: string; at: Date } {
  const at = new Date(Math.ceil((Date.now() + hoursAhead * 3_600_000) / 1_800_000) * 1_800_000)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at).map((p) => [p.type, p.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, at }
}

async function freeSlot(providerId: string, hoursAhead: number, minutes: number, earliest: number, latest: number): Promise<{ date: string; time: string }> {
  const tries = Array.from({ length: (latest - earliest) * 2 + 1 }, (_, i) => earliest + i / 2)
    .sort((a, b) => Math.abs(a - hoursAhead) - Math.abs(b - hoursAhead) || a - b)
  for (const hours of tries) {
    const slot = localSlot(hours)
    const ends = new Date(slot.at.getTime() + minutes * 60_000)
    const [taken] = await db.query(`SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1`, [providerId, slot.at, ends])
    if (!taken) return slot
  }
  throw new Error(`No free ${minutes}-minute slot ${earliest}–${latest} hours ahead`)
}

const checkoutId = (url: string | null | undefined) => (url ? new URL(url).searchParams.get('id') : null)

type Kid = { displayName: string; birthDate: string; gender: 'male' | 'female'; level: LevelInput }

async function person(email: string, name: string, phone: string, roles: { coaching?: boolean; hitting?: boolean; level?: LevelInput; playsTennis?: boolean; kid?: Kid } = {}): Promise<Actor> {
  const existing = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  const actor = await account(existing[0]?.id ?? newId('usr'), email, name, phone)
  if (actor.onboarded) return actor
  return (await runAs(actor)('onboarding.complete', {
    displayName: name, adult: true, offersCoaching: roles.coaching ?? false, offersHitting: roles.hitting ?? false,
    playsTennis: roles.playsTennis ?? true, level: roles.level,
    booksForKids: Boolean(roles.kid), kids: roles.kid ? [{ ...roles.kid, guardianConsent: true }] : [],
  }))!.actor
}

async function account(id: string, email: string, name: string, phone: string): Promise<Actor> {
  const actor = await ensureActor(db, { id, email, name, phone })
  await devPrepare(db, actor.userId)
  return (await loadActor(db, actor.userId))!
}

export async function seed(): Promise<boolean> {
  if (paymentsMode() !== 'dev') throw new Error('Seed data is for local development only.')
  if ((await db.query(`SELECT 1 FROM providers LIMIT 1`)).length) return false
  const alex = (await person('alex@demo.vamoverse.app', 'Alex Rivera', '+14155550101', { coaching: true, level: { utrSingles: 9.4, ntrp: 5 } })) as ProviderActor
  await db.query(`UPDATE providers SET venmo_handle = 'alex-rivera-tennis', venmo_qr = $2, zelle_qr = $3, zelle_contact = 'alex@demo.vamoverse.app' WHERE id = $1`,
    [alex.providerId, 'https://venmo.com/code?user_id=3141592653589793238&created=1732500000',
      'https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCBSaXZlcmEiLCJ0b2tlbiI6ImFsZXhAZGVtby52YW1vdmVyc2UuYXBwIiwiYWN0aW9uIjoicGF5bWVudCJ9'])
  const sam = (await person('sam@demo.vamoverse.app', 'Sam Okafor', '+14155550102', { hitting: true, level: { utrSingles: 10.5, utrProfileId: '2547893' } })) as ProviderActor
  const maya = await person('maya@demo.vamoverse.app', 'Maya Chen', '+14155550103', { level: { ntrp: 3.5 } })
  const sarah = await person('sarah@demo.vamoverse.app', 'Sarah Patel', '+14155550104', { level: { ntrp: 3.5 } })
  const dave = await person('dave@demo.vamoverse.app', 'Dave Kim', '+14155550105', {
    playsTennis: false, kid: { displayName: 'Mia Kim', birthDate: born(8, 80), gender: 'female', level: { tier: 'orange_ball' } },
  })
  const ken = await person('ken@demo.vamoverse.app', 'Ken Ito', '+14155550107', {
    playsTennis: false, kid: { displayName: 'Kai Ito', birthDate: born(13, 130), gender: 'male', level: { tier: 'green_ball' } },
  })
  const lee = await account(newId('usr'), 'lee@demo.vamoverse.app', 'Lee Park', '+14155550106')
  await db.query(`UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1`, [lee.userId])
  await tx((t) => claimUsername(t, lee.userId, 'Lee Park'))
  await tx((t) => setUsername(t, alex.userId, 'alexrivera.tennis'))
  await db.query(`UPDATE users u SET city = v.city FROM (VALUES ('alex', 'San Jose'), ('sam', 'Fremont'), ('maya', 'Fremont'), ('sarah', 'Fremont'),
    ('dave', 'Fremont'), ('ken', 'San Jose'), ('lee', 'Oakland')) v(name, city) WHERE u.email = v.name || '@demo.vamoverse.app'`)
  await db.query(`UPDATE players SET utr_singles = 5.2 WHERE user_id = (SELECT id FROM users WHERE email = 'ken@demo.vamoverse.app') AND guardian_user_id IS NULL`)
  await account(newId('usr'), 'newbie@demo.vamoverse.app', 'Nico Newbie', '+14155550108')
  const coach = runAs(alex)
  const hitter = runAs(sam)

  for (const p of [alex, sam]) {
    await runAs(p)('payouts.connect', {})
    await simulate(db, 'connect', p.providerId)
  }
  await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [alex.providerId])
  await coach('provider.update', {
    headline: 'USPTA pro · adult doubles and junior development', homeArea: 'Fremont & San Jose',
    ratePrivateCents: 9000, rateSemiPrivateCents: 6000, rateGroupCents: 4000, cancelWindowHours: 24, privateMinutes: 60,
  })
  await hitter('provider.update', { headline: 'Former D1 player · consistent, heavy ball', homeArea: 'Fremont', rateHittingCents: 6000, hittingMinutes: 60 })
  const weekdays = (days: number[], startTime: string, endTime: string) => days.map((weekday) => ({ weekday, startTime, endTime }))
  await coach('hours.set', { hours: [...weekdays([1, 2, 3, 4, 5], '15:00', '20:00'), ...weekdays([0, 6], '08:00', '13:00')], gapMinutes: 15 })
  await hitter('hours.set', { hours: [...weekdays([1, 3, 5], '07:00', '10:00'), ...weekdays([0, 6], '07:00', '12:00')] })
  await coach('payHow.update', { takesCash: true })
  await hitter('payHow.update', { takesCash: true })
  const thisYear = new Date().getUTCFullYear()
  await coach('certifications.save', { name: 'USPTA', level: 'Elite Professional', yearEarned: 2016, expiresOn: `${thisYear + 1}-12-31`, proofUrl: 'https://example.com/uspta' })
  await coach('certifications.save', { name: 'USTA High Performance', yearEarned: 2020 })
  await coach('certifications.save', { name: 'PTR', level: 'Professional', yearEarned: 2012, expiresOn: inDays(-40) })

  const court = await coach('courts.save', { name: 'Fremont Tennis Center', address: '1801 Stevenson Blvd, Fremont, CA 94538', bookingNote: '7 days ahead at 8 AM', bookingUrl: 'https://example.com/courts' })
  const clinic = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: '3.5 Doubles Clinic', capacity: 8, priceCents: 4000, methods: ['card', 'venmo', 'zelle'], acceptsCredits: true,
    discipline: 'doubles', levelSystem: 'ntrp', levelMin: 3, levelMax: 4, courtId: court.id,
    startDate: inDays(1), startTime: '18:30', durationMinutes: 90, repeatWeekdays: [weekdayOf(inDays(1))],
  })
  const privateLesson = await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle'], cardTiming: 'after_session', acceptsCredits: true, audience: 'all', courtId: court.id,
    startDate: inDays(2), startTime: '16:00', durationMinutes: 60, slotsPerDay: 3, repeatWeekdays: [weekdayOf(inDays(2)), weekdayOf(inDays(4))],
  })
  const juniors = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Junior Development (10–14)', capacity: 6, priceCents: 3500, methods: ['venmo', 'zelle', 'cash'], audience: 'juniors', courtId: court.id,
    startDate: inDays(3), startTime: '15:30', durationMinutes: 75, repeatWeekdays: [weekdayOf(inDays(3))],
  })
  await coach('packages.save', { name: '10 private lessons', credits: 10, priceCents: 80000, validDays: 180, durationMinutes: 60, kinds: ['private'] })
  await hitter('offerings.create', { holidays: 'keep',
    kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['card'],
    startDate: inDays(1), startTime: '07:00', durationMinutes: 60, slotsPerDay: 2, repeatWeekdays: [0, 6, weekdayOf(inDays(1))],
  })

  await runAs(maya)('players.update', { playerId: maya.playerId, ntrp: 3.5, gender: 'female' })
  await runAs(sarah)('players.update', { playerId: sarah.playerId, ntrp: 3.5, gender: 'female' })
  const [clinicSession] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [clinic.offering.id])
  for (const [player, method] of [[maya, 'card'], [sarah, 'venmo']] as const) {
    const booked = await runAs(player)('bookings.create', { sessionId: clinicSession.id, method })
    if (booked.checkoutUrl) await simulate(db, 'checkout', new URL(booked.checkoutUrl).searchParams.get('id')!)
  }
  const [, laterClinic] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2`, [clinic.offering.id])
  const refunded = await runAs(sarah)('bookings.create', { sessionId: laterClinic.id, method: 'card' })
  if (refunded.checkoutUrl) await simulate(db, 'checkout', new URL(refunded.checkoutUrl).searchParams.get('id')!)
  await coach('bookings.cancel', { bookingId: refunded.booking.id })
  await hitter('bookings.create', { sessionId: laterClinic.id, method: 'venmo' })
  const saturday = inDays(5 + ((6 - weekdayOf(inDays(5)) + 7) % 7))
  const matchPlay = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Saturday Match Play', capacity: 2, priceCents: 3000, methods: ['venmo', 'cash'], courtId: court.id,
    startDate: saturday, startTime: '10:00', durationMinutes: 90, repeatWeekdays: [weekdayOf(saturday)],
  })
  const [matchSession] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [matchPlay.offering.id])
  for (const [player, method] of [[maya, 'cash'], [sarah, 'venmo'], [sam, 'cash']] as const) {
    const placed = await runAs(player)('bookings.create', { sessionId: matchSession.id, method })
    if (player === sarah) await runAs(sarah)('bookings.markSent', { bookingId: placed.booking.id, method: 'venmo' })
  }
  const cardioDay = inDays(2)
  const cardio = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Cardio Tennis', capacity: 3, priceCents: 2500, methods: ['venmo', 'cash'], courtId: court.id,
    startDate: cardioDay, startTime: '09:00', durationMinutes: 60, repeatWeekdays: [weekdayOf(cardioDay)],
  })
  const [cardioSession] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [cardio.offering.id])
  for (const [player, method] of [[maya, 'venmo'], [sarah, 'cash']] as const) await runAs(player)('bookings.create', { sessionId: cardioSession.id, method })
  const semi = await coach('offerings.create', { holidays: 'keep',
    kind: 'semi_private', title: 'Small group lesson', capacity: 2, priceCents: 6000, methods: ['venmo', 'zelle', 'cash'], courtId: court.id,
    startDate: inDays(4), startTime: '09:00', durationMinutes: 60, allowOverlap: true,
  })
  for (const [player, method] of [[maya, 'cash'], [sarah, 'zelle']] as const) await runAs(player)('bookings.create', { sessionId: semi.sessionId!, method })
  const lastMonth = `date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles') - interval '20 days'`
  await db.query(`UPDATE payments SET created_at = (${lastMonth}) AT TIME ZONE 'America/Los_Angeles', paid_at = (${lastMonth}) AT TIME ZONE 'America/Los_Angeles' WHERE booking_id = $1`, [refunded.booking.id])
  await db.query(`UPDATE payment_refunds SET refunded_at = (${lastMonth} + interval '2 days') AT TIME ZONE 'America/Los_Angeles' WHERE payment_id IN (SELECT id FROM payments WHERE booking_id = $1)`, [refunded.booking.id])
  const noah = await runAs(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: born(10, 100), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } })
  const leo = await runAs(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: born(12, 150), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } })
  const kai = (await runAs(ken)('family.list', {})).find((p) => p.displayName === 'Kai Ito')!
  const ren = await runAs(ken)('family.addJunior', { displayName: 'Ren Ito', birthDate: born(12, 30), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } })
  const siblings = await coach('offerings.create', { holidays: 'keep',
    kind: 'semi_private', title: 'Junior small group', capacity: 2, audience: 'juniors', priceCents: 6000, methods: ['venmo', 'zelle', 'cash'], courtId: court.id,
    startDate: inDays(4), startTime: '10:30', durationMinutes: 60, allowOverlap: true,
  })
  await runAs(ken)('bookings.create', { sessionId: siblings.sessionId!, playerIds: [kai.id, ren.id], method: 'venmo' })
  await db.query(`UPDATE players SET tier = NULL WHERE id = $1`, [noah.id])
  const [miaSession] = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now() + interval '2 days' AND (starts_at AT TIME ZONE $2)::time = '18:00' ORDER BY starts_at LIMIT 1`, [privateLesson.offering.id, DEFAULT_TIME_ZONE])
  const miaId = (await runAs(dave)('family.list', {})).find((p) => p.displayName === 'Mia Kim')!.id
  await runAs(dave)('bookings.create', { sessionId: miaSession.id, playerIds: [miaId], method: 'venmo' })
  const [{ code }] = await db.query<{ code: string }>(`SELECT invite_code AS code FROM providers WHERE id = $1`, [alex.providerId])
  for (const [who, playerId] of [[dave, leo.id], [maya, maya.playerId!]] as const) await runAs(who)('clients.join', { code, playerId }).catch(() => null)
  const leoDay = inDays(6)
  await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Leo’s private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle', 'cash'], cardTiming: 'at_booking', courtId: court.id,
    startDate: leoDay, startTime: '17:00', durationMinutes: 60, repeatWeekdays: [weekdayOf(leoDay)], endDate: addDays(leoDay, 28), playerId: leo.id, allowOverlap: true,
  })
  await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Maya’s private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'cash'], cardTiming: 'at_booking', courtId: court.id,
    startDate: inDays(10), startTime: '13:00', durationMinutes: 60, playerId: maya.playerId, allowOverlap: true,
  })
  const [juniorSession, pastJuniorSession] = await db.query<{ id: string; startsAt: Date; endsAt: Date; timezone: string }>(
    `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at LIMIT 2`, [juniors.offering.id])
  await runAs(dave)('bookings.create', { sessionId: juniorSession.id, playerIds: [leo.id], method: 'zelle' })
  await coach('sessions.move', { sessionId: juniorSession.id, startTime: '16:30' })
  const owed = await runAs(dave)('bookings.create', { sessionId: pastJuniorSession.id, playerIds: [leo.id], method: 'venmo' })
  const localDay = (days: number, time: string) => `((date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') + interval '${days} days' + time '${time}') AT TIME ZONE 'America/Los_Angeles')`
  const forgetNotices = (sessionId: string) => db.query(
    `DELETE FROM notifications WHERE kind IN ('booking.new','booking.confirmed','booking.invited') AND (link LIKE '%' || $1 || '%' OR EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = $1 AND notifications.link LIKE '%' || b.id || '%'))`, [sessionId])
  const forgetUpdates = (sessionId: string) => db.query(
    `DELETE FROM messages WHERE subject_type = 'booking' AND subject_id IN (SELECT id FROM bookings WHERE session_id = $1)`, [sessionId])
  await db.query(
    `UPDATE sessions SET starts_at = ($2::timestamptz AT TIME ZONE $4 - interval '7 days') AT TIME ZONE $4, ends_at = ($3::timestamptz AT TIME ZONE $4 - interval '7 days') AT TIME ZONE $4 WHERE id = $1`,
    [pastJuniorSession.id, juniorSession.startsAt, juniorSession.endsAt, juniorSession.timezone])
  await forgetNotices(pastJuniorSession.id)
  await forgetUpdates(pastJuniorSession.id)
  await coach('money.remind', { bookingId: owed.booking.id })
  const [pastPrivate] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at DESC LIMIT 1`, [privateLesson.offering.id])
  const failed = await runAs(maya)('bookings.create', { sessionId: pastPrivate.id, method: 'card' })
  if (failed.checkoutUrl) await simulate(db, 'checkout', new URL(failed.checkoutUrl).searchParams.get('id')!)
  await db.query(`UPDATE sessions SET starts_at = ${localDay(-2, '16:00')}, ends_at = ${localDay(-2, '17:00')} WHERE id = $1`, [pastPrivate.id])
  await forgetNotices(pastPrivate.id)
  await forgetUpdates(pastPrivate.id)
  await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = (SELECT ends_at FROM sessions WHERE id = $2), updated_at = now() WHERE id = $1`, [failed.booking.id, pastPrivate.id])
  const campStart = inDays(21 + ((8 - weekdayOf(inDays(21))) % 7))
  const camp = await coach('events.create', {
    kind: 'camp', title: 'Junior Camp', description: 'Five mornings of technique, footwork and match play. Bring water and a hat.',
    audience: 'juniors', courtId: court.id, methods: ['card', 'venmo'], capacity: 12, ageMin: 8, ageMax: 14,
    level: { tiers: ['orange_ball', 'green_ball', 'beginner', 'intermediate'] },
    schedule: { startDate: campStart, endDate: addDays(campStart, 4), weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [
      { label: 'Whole week', priceCents: 42500, earlyPriceCents: 37500, earlyUntil: inDays(10) },
      { label: 'Mon–Wed', priceCents: 27000, dates: [campStart, addDays(campStart, 1), addDays(campStart, 2)], capacity: 1 },
    ],
    waiverBody: 'I understand tennis involves physical activity and some risk of injury. I allow my child to take part and agree to follow the coaches’ instructions.',
  })
  await coach('events.publish', { eventId: camp.event.id })
  // Build 76 (F2): one base-seed day plan so the camp Day-plan view renders
  // rows on a default seed (no plan = title + date only).
  const [planDay] = await db.query<{ id: string }>(
    `SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY date LIMIT 1`, [camp.event.id])
  await coach('events.postDayPlan', { eventId: camp.event.id, dayId: planDay.id, skills: ['volley', 'strategy'], note: 'Serves and point play. Bring water.' })
  await coach('clients.import', { contacts: [{ name: 'Priya Shah', email: 'priya@demo.vamoverse.app' }, { name: 'Tom Lee', phone: '(415) 555-0142' }] })
  const { threadId } = await runAs(maya)('messages.start', { providerId: alex.providerId })
  await runAs(maya)('messages.send', { threadId, body: 'Hi Alex! Could we work on my second serve at the clinic this week?' })
  await coach('messages.send', { threadId, body: 'Absolutely. Bring a basket of balls and we’ll start with the toss.' })
  const clinicThread = await coach('messages.start', { sessionId: clinicSession.id })
  const clinicRef = mentionRef(clinicThread.threadId, maya.userId, sarah.userId)
  const clinicBody = 'Sarah, are you coming to clinic? @member'
  const clinicAt = clinicBody.indexOf('@member')
  await runAs(maya)('messages.send', { threadId: clinicThread.threadId, body: clinicBody, mentions: [clinicRef], mentionSpans: [{ ref: clinicRef, start: clinicAt, end: clinicAt + 7 }] })

  const campView = await runAs(dave)('events.view', { eventId: camp.event.id })
  const [whole, monWed] = campView.options
  const waiver = campView.waiver!
  const mia = campView.family.find((p) => p.displayName === 'Mia Kim')!
  for (const [player, option, consent, method] of [[leo.id, whole.id, false, 'card'], [mia.id, monWed.id, true, 'venmo']] as const) {
    const signed = await runAs(dave)('events.register', { eventId: camp.event.id, optionId: option, playerId: player, photoConsent: consent, waiver: { waiverId: waiver.id, signatureName: 'Dave Kim', agree: true }, method })
    if (signed.checkoutUrl) await simulate(db, 'checkout', new URL(signed.checkoutUrl).searchParams.get('id')!)
  }
  const ava = await runAs(sarah)('family.addJunior', { displayName: 'Ava Patel', birthDate: born(10, 60), gender: 'female', guardianConsent: true, level: { tier: 'green_ball' } })
  await runAs(sarah)('events.register', { eventId: camp.event.id, optionId: monWed.id, playerId: ava.id, photoConsent: true, waiver: { waiverId: waiver.id, signatureName: 'Sarah Patel', agree: true }, method: 'venmo' })
  const held = await runAs(ken)('events.register', { eventId: camp.event.id, optionId: whole.id, playerId: ren.id, photoConsent: true, waiver: { waiverId: waiver.id, signatureName: 'Ken Ito', agree: true }, method: 'card' })
  await db.query(`UPDATE event_registrations SET hold_expires_at = now() + interval '4 hours' WHERE id = $1 AND status = 'held'`, [held.registration.id])
  const winterStart = inDays(35 + ((8 - weekdayOf(inDays(35))) % 7))
  const winter = await coach('events.create', {
    kind: 'camp', title: 'Winter Camp', description: 'Three mornings of serves, returns and point play for ages 10 to 14.',
    audience: 'juniors', courtId: court.id, methods: ['card', 'venmo', 'cash'], capacity: 16, ageMin: 10, ageMax: 14,
    schedule: { startDate: winterStart, endDate: addDays(winterStart, 2), weekdays: [1, 2, 3], startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'All three days', priceCents: 30000 }],
  })
  await coach('events.publish', { eventId: winter.event.id })
  const campThread = await coach('messages.start', { eventId: camp.event.id })
  await coach('messages.send', { threadId: campThread.threadId, body: 'Welcome to camp! Courts 1–4, bring water and a hat.' })
  const leoSignup = (await coach('events.registrations', { eventId: camp.event.id })).find((r) => r.playerName === 'Leo Kim')!
  const familyThread = await coach('messages.start', { registrationId: leoSignup.registrationId })
  await coach('messages.send', { threadId: familyThread.threadId, body: 'Leo can bring his own racquet on Friday for the tournament.' })

  const matchDay = inDays(28 + ((6 - weekdayOf(inDays(28)) + 7) % 7))
  const fall = await coach('events.create', {
    kind: 'match', title: 'Fremont Open', description: 'Boys 14U singles and open doubles. Check in 20 minutes before your match.',
    audience: 'all', courtId: court.id, methods: ['cash'], capacity: 48,
    schedule: { startDate: matchDay, endDate: addDays(matchDay, 1), startTime: '08:00', endTime: '18:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
    options: [
      { label: 'Boys 14U singles', priceCents: 4500, capacity: 16, division: { format: 'singles', gender: 'boys', ageMax: 14 } },
      { label: 'Open doubles', priceCents: 3000, capacity: 16, division: { format: 'doubles', gender: 'open', level: { system: 'ntrp', min: 3, max: 5 } } },
    ],
  })
  await coach('events.publish', { eventId: fall.event.id })
  const [boys, doubles] = (await coach('events.get', { eventId: fall.event.id })).options
  const ravi = await runAs(sarah)('family.addJunior', { displayName: 'Ravi Patel', birthDate: born(13, 200), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } })
  await db.query(`UPDATE players SET utr_singles = 4.1, tier = NULL WHERE id = $1`, [ravi.id])
  await db.query(`UPDATE players SET utr_singles = 3.2, tier = NULL WHERE id = $1`, [kai.id])
  for (const [parent, playerId, consent] of [[sarah, ravi.id, true], [ken, kai.id, true], [dave, leo.id, false], [ken, ren.id, true]] as const) {
    await runAs(parent)('events.register', { eventId: fall.event.id, optionId: boys.id, playerId, photoConsent: consent })
  }
  const generated = await coach('draws.generate', { optionId: boys.id, format: 'single_elimination', seeding: 'rating' })
  const seedOrder = ['Ravi Patel', 'Kai Ito', 'Leo Kim', 'Ren Ito'].map((name) => generated.entries.find((e) => e.names[0] === name)!.key)
  const seeded = await coach('draws.setSeeds', { optionId: boys.id, order: seedOrder })
  await coach('draws.publish', { optionId: boys.id })
  const [sf1, sf2] = seeded.rounds[0].matches
  const at = (time: string) => zonedToUtc(matchDay, time, fall.event.timezone).toISOString()
  await coach('matches.schedule', { matchId: sf1.id, startsAt: at('09:00'), courtLabel: 'Court 1' })
  await coach('matches.schedule', { matchId: sf2.id, startsAt: at('09:00'), courtLabel: 'Court 2' })
  await coach('matches.result', { matchId: sf1.id, outcome: 'completed', winner: 'a', sets: [{ a: 6, b: 3 }, { a: 6, b: 4 }] })
  const mayaEntry = await runAs(maya)('events.register', { eventId: fall.event.id, optionId: doubles.id, playerId: maya.playerId, photoConsent: true })
  const partnerLink = (await runAs(maya)('events.registration', { registrationId: mayaEntry.registration.id })).partnerLink!
  await runAs(sarah)('events.register', { eventId: fall.event.id, optionId: doubles.id, playerId: sarah.playerId, photoConsent: true, partner: { inviteCode: new URL(partnerLink).searchParams.get('partner')! } })
  await db.query(`UPDATE players SET ntrp = 4.5, utr_singles = NULL WHERE id = $1`, [sam.playerId])
  await runAs(sam)('events.register', { eventId: fall.event.id, optionId: doubles.id, playerId: sam.playerId, photoConsent: true, partner: { lookingForPartner: true } })
  await db.query(`UPDATE players SET ntrp = NULL, utr_singles = 10.5 WHERE id = $1`, [sam.playerId])

  await coach('provider.update', { bio: 'I’ve coached in Fremont and San Jose for twelve years: adult doubles, junior development and match play. Lessons are relaxed, focused and fun.' })
  const pastDay = (days: number) => `((now() AT TIME ZONE 'America/Los_Angeles')::date - ${days})`
  const olivia = await person('olivia@demo.vamoverse.app', 'Olivia Martinez', '+14155550109', { level: { ntrp: 3.5 } })
  await db.query(`UPDATE users SET city = 'Fremont' WHERE id = $1`, [olivia.userId])
  const hoursUntil = (days: number, time: string) => (zonedToUtc(inDays(days), time, DEFAULT_TIME_ZONE).getTime() - Date.now()) / 3_600_000
  const oliviaSlot = await freeSlot(alex.providerId, hoursUntil(9, '10:00'), 60, hoursUntil(9, '08:00'), hoursUntil(9, '17:00'))
  const oliviaLesson = await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Olivia’s private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], courtId: court.id,
    startDate: oliviaSlot.date, startTime: oliviaSlot.time, durationMinutes: 60, allowOverlap: true,
  })
  const oliviaBooked = await runAs(olivia)('bookings.create', { sessionId: oliviaLesson.sessionId!, method: 'cash' })
  await db.query(`UPDATE sessions SET starts_at = ${localDay(-12, '10:00')}, ends_at = ${localDay(-12, '11:00')}, status = 'completed' WHERE id = $1`, [oliviaLesson.sessionId])
  await db.query(`UPDATE offerings SET start_date = ${pastDay(12)}, start_time = '10:00' WHERE id = $1`, [oliviaLesson.offering.id])
  await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'paid_external', created_at = ${localDay(-14, '18:00')}, updated_at = now() WHERE id = $1`, [oliviaBooked.booking.id])
  await forgetNotices(oliviaLesson.sessionId!)
  await db.query(`DELETE FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [alex.providerId, olivia.userId])
  await postSystemMessage(db, { kind: 'booked', bookingIds: [oliviaBooked.booking.id] })
  await db.query(`UPDATE messages m SET created_at = ${localDay(-14, '18:00')} FROM conversations c WHERE m.conversation_id = c.id AND c.provider_id = $1 AND c.direct_user_id = $2`, [alex.providerId, olivia.userId])
  await db.query(`UPDATE conversations SET last_message_at = ${localDay(-14, '18:00')} WHERE provider_id = $1 AND direct_user_id = $2`, [alex.providerId, olivia.userId])

  const clinicSlot = await freeSlot(alex.providerId, hoursUntil(9, '10:00'), 60, hoursUntil(9, '08:00'), hoursUntil(9, '17:00'))
  const fallClinic = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Fall Junior Clinic', capacity: 8, priceCents: 3500, methods: ['venmo', 'cash'], audience: 'juniors', courtId: court.id,
    startDate: clinicSlot.date, startTime: clinicSlot.time, durationMinutes: 60, allowOverlap: true,
  })
  const avaBooked = await runAs(sarah)('bookings.create', { sessionId: fallClinic.sessionId!, playerIds: [ava.id], method: 'cash' })
  await db.query(`UPDATE sessions SET starts_at = ${localDay(-28, '09:00')}, ends_at = ${localDay(-28, '10:00')}, status = 'completed' WHERE id = $1`, [fallClinic.sessionId])
  await db.query(`UPDATE offerings SET start_date = ${pastDay(70)}, start_time = '09:00', repeat_weekdays = ARRAY[extract(dow FROM ${pastDay(28)})::int], end_date = ${pastDay(28)}, status = 'archived' WHERE id = $1`, [fallClinic.offering.id])
  await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'paid_external', updated_at = now() WHERE id = $1`, [avaBooked.booking.id])
  await forgetNotices(fallClinic.sessionId!)

  const summer = await coach('events.create', {
    kind: 'camp', title: 'Summer Camp 2026', description: 'A week of drills, footwork and match play.', audience: 'juniors', courtId: court.id, methods: ['venmo', 'cash'],
    capacity: 12, ageMin: 8, ageMax: 14, schedule: { startDate: inDays(60), endDate: inDays(64), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 32500 }],
  })
  await db.query(
    `UPDATE event_days d SET date = v.day, starts_at = (v.day + time '09:00') AT TIME ZONE 'America/Los_Angeles', ends_at = (v.day + time '12:00') AT TIME ZONE 'America/Los_Angeles'
     FROM (SELECT id, DATE '2026-07-13' + (row_number() OVER (ORDER BY date) - 1)::int AS day FROM event_days WHERE event_id = $1) v WHERE d.id = v.id`, [summer.event.id])
  await db.query(`UPDATE events SET status = 'completed' WHERE id = $1`, [summer.event.id])

  const openAt = async (providerId: string, days: number, time: string, minutes: number): Promise<{ date: string; time: string }> => {
    const date = inDays(days)
    const [h, m] = time.split(':').map(Number)
    for (let step = 0; step < 12; step++) {
      const total = h * 60 + m + step * 30
      const at = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
      const starts = zonedToUtc(date, at, DEFAULT_TIME_ZONE)
      const [taken] = await db.query(`SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1`, [providerId, starts, new Date(starts.getTime() + minutes * 60_000)])
      if (!taken) return { date, time: at }
    }
    throw new Error(`No free ${minutes}-minute slot on day ${days}`)
  }

  const hittingSlot = await openAt(sam.providerId, 6, '09:30', 60)
  const hittingRequest = await hitter('offerings.create', { holidays: 'keep',
    kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['card'], audience: 'adults', levelSystem: 'ntrp', levelMin: 4.5, levelMax: 6,
    startDate: hittingSlot.date, startTime: hittingSlot.time, durationMinutes: 60, allowOverlap: true,
  })
  await runAs(olivia)('bookings.create', { sessionId: hittingRequest.sessionId!, method: 'card' })

  const [prepaidPack] = await coach('packages.list', {})
  const prepaidBuy = await runAs(maya)('packages.buy', { packageId: prepaidPack.id })
  await simulate(db, 'checkout', checkoutId(prepaidBuy.checkoutUrl)!)
  let juniorLesson: { id: string; time: string } | null = null
  for (const days of [8, 10] as const) {
    if (juniorLesson) {
      let date = ''
      for (let day = days; day < days + 14 && !date; day++) {
        const slot = await openAt(alex.providerId, day, juniorLesson.time, 60)
        if (slot.time === juniorLesson.time) date = slot.date
      }
      if (!date) throw new Error('No free junior opening at the definition’s own time')
      await coach('offerings.addDate', { offeringId: juniorLesson.id, date, allowOverlap: true })
      continue
    }
    const slot = await openAt(alex.providerId, days, '17:00', 60)
    const created = await coach('offerings.create', { holidays: 'keep',
      kind: 'private', title: 'Junior private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo'], cardTiming: 'at_booking', audience: 'juniors', courtId: court.id,
      startDate: slot.date, startTime: slot.time, durationMinutes: 60, allowOverlap: true,
    })
    juniorLesson = { id: created.offering.id, time: slot.time }
  }

  const winterJuniorStart = inDays(14 + ((8 - weekdayOf(inDays(14))) % 7))
  const winterJunior = await coach('events.create', {
    kind: 'camp', title: 'Winter Junior Camp', description: 'Three days of serves, returns and match play for ages 8 to 14. Bring water and a snack.',
    audience: 'juniors', courtId: court.id, methods: ['card', 'venmo'], capacity: 20, ageMin: 8, ageMax: 14,
    schedule: { startDate: winterJuniorStart, endDate: addDays(winterJuniorStart, 2), weekdays: [1, 2, 3], startTime: '09:00', endTime: '15:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    pricing: { mode: 'full', priceCents: 22500 },
    waiverBody: 'I understand tennis involves physical activity and some risk of injury. I allow my child to take part and agree to follow the coaches’ instructions.',
  })
  await coach('events.publish', { eventId: winterJunior.event.id })

  const outsideSlot = await openAt(alex.providerId, 5, '17:00', 60)
  const outside = await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Leo’s private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], audience: 'juniors', courtId: court.id,
    startDate: outsideSlot.date, startTime: outsideSlot.time, durationMinutes: 60, allowOverlap: true,
  })
  const outsideBooked = await runAs(dave)('bookings.create', { sessionId: outside.sessionId!, playerIds: [leo.id], method: 'venmo' })
  await runAs(dave)('bookings.markSent', { bookingId: outsideBooked.booking.id, method: 'venmo' })
  await coach('bookings.markPaid', { bookingId: outsideBooked.booking.id, method: 'venmo' })
  await coach('sessions.cancel', { sessionId: outside.sessionId! })

  for (const [offeringId, sessionId] of [[cardio.offering.id, cardioSession.id], [matchPlay.offering.id, matchSession.id]] as const) {
    const groupThread = await coach('messages.start', { sessionId })
    for (const player of [maya, sarah]) await runAs(player)('messages.setShowName', { threadId: groupThread.threadId, show: true })
  }

  // Build 79 (79-1): legacy pre-created empty Private-lesson slots are gone —
  // open 1-on-1 time comes from Availability hours (set above). Sessions that
  // fixtures booked (Mia's, the failed-payment past one) stay.
  await db.query(`DELETE FROM sessions s USING offerings o WHERE s.offering_id = o.id AND o.title = 'Private lesson' AND o.kind = 'private'
    AND s.status = 'scheduled' AND s.starts_at > now() AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)`)

  return true
}

export const PAYMENT_FIXTURE_TITLE = 'Private lesson · Card at booking'

async function actorByPhone(phone: string): Promise<Actor> {
  const [row] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  if (!row) throw new Error('Run the seed first.')
  return (await loadActor(db, row.id))!
}

export async function seedPaidLessonFixture(): Promise<boolean> {
  if (paymentsMode() !== 'dev') throw new Error('Seed data is for local development only.')
  const alex = (await actorByPhone('+14155550101')) as ProviderActor
  const dave = await actorByPhone('+14155550105')
  if ((await db.query(`SELECT 1 FROM offerings WHERE provider_id = $1 AND title = $2`, [alex.providerId, PAYMENT_FIXTURE_TITLE])).length) return false
  const noah = (await runAs(dave)('family.list', {})).find((p) => p.displayName === 'Noah Kim')
  if (!noah) throw new Error('Run the seed first.')
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1`, [alex.providerId])
  const soon = await freeSlot(alex.providerId, 20, 60, 16, 22)
  const lesson = await runAs(alex)('offerings.create', { holidays: 'keep',
    kind: 'private', title: PAYMENT_FIXTURE_TITLE, capacity: 1, priceCents: 9000, methods: ['card', 'venmo'], cardTiming: 'at_booking', audience: 'all', courtId: court.id,
    startDate: soon.date, startTime: soon.time, durationMinutes: 60, allowOverlap: true,
  })
  await runAs(dave)('players.update', { playerId: noah.id, tier: 'green_ball' })
  const booked = await runAs(dave)('bookings.create', { sessionId: lesson.sessionId!, playerIds: [noah.id], method: 'card' })
  const checkout = checkoutId(booked.checkoutUrl)
  if (checkout) await simulate(db, 'checkout', checkout)
  await db.query(`UPDATE players SET tier = NULL WHERE id = $1`, [noah.id])
  return true
}

export const SELF_PLAY_FIXTURE_TITLE = 'Hit with Alex'

async function openForAll(providerIds: string[], days: number, time: string, minutes: number): Promise<{ date: string; time: string }> {
  const date = inDays(days)
  const [h, m] = time.split(':').map(Number)
  for (let step = 0; step < 12; step++) {
    const total = h * 60 + m + step * 30
    const at = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    const starts = zonedToUtc(date, at, DEFAULT_TIME_ZONE)
    const [taken] = await db.query(`SELECT 1 FROM sessions WHERE provider_id = ANY($1) AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1`, [providerIds, starts, new Date(starts.getTime() + minutes * 60_000)])
    if (!taken) return { date, time: at }
  }
  throw new Error(`No ${minutes}-minute opening for both coaches on day ${days}`)
}

export async function seedSelfPlayFixture(): Promise<boolean> {
  assertSelfPlayEnv(process.env)
  const alex = (await actorByPhone('+14155550101')) as ProviderActor
  const sam = (await actorByPhone('+14155550102')) as ProviderActor
  const offers = await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 AND title = $2`, [sam.providerId, SELF_PLAY_FIXTURE_TITLE])
  const selfBookings = await db.query<{ id: string; offeringId: string; status: string; method: string | null }>(
    `SELECT b.id, b.offering_id AS "offeringId", b.status, b.pay_method AS method FROM bookings b JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id
     WHERE p.user_id = $1 AND b.booked_by_user_id = $1 AND pr.user_id <> $1`, [alex.userId])
  if (offers.length > 1) throw new Error('Self-play fixture stopped, nothing written: more than one Hit with Alex offering exists.')
  if (offers.length === 1) {
    const [sessions] = await db.query<{ n: number; scheduled: number }>(`SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'scheduled')::int AS scheduled FROM sessions WHERE offering_id = $1`, [offers[0].id])
    const [bookings] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1`, [offers[0].id])
    const whole = sessions.n === 1 && sessions.scheduled === 1 && bookings.n === 1 && selfBookings.length === 1 && selfBookings[0].offeringId === offers[0].id && selfBookings[0].status === 'confirmed' && selfBookings[0].method === 'cash'
    if (!whole) throw new Error('Self-play fixture stopped, nothing written: Hit with Alex exists without exactly one confirmed cash self-booking by Alex on its one scheduled session.')
    return false
  }
  if (selfBookings.length) throw new Error('Self-play fixture stopped, nothing written: Alex already has a self-play booking that is not this fixture.')
  const [level] = await db.query<{ ntrp: number | null }>(`SELECT ntrp FROM players WHERE id = $1`, [alex.playerId])
  if (level?.ntrp == null || level.ntrp < 4.5 || level.ntrp > 6) throw new Error('Self-play fixture stopped, nothing written: Alex has no level that fits the hit.')
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1`, [sam.providerId])
  const slot = await openForAll([alex.providerId, sam.providerId], 2, '15:00', 60)
  const hit = await runAs(sam)('offerings.create', { holidays: 'keep',
    kind: 'hitting', title: SELF_PLAY_FIXTURE_TITLE, capacity: 1, priceCents: 6000, methods: ['cash'], audience: 'adults', levelSystem: 'ntrp', levelMin: 4.5, levelMax: 6,
    ...(court ? { courtId: court.id } : {}), startDate: slot.date, startTime: slot.time, durationMinutes: 60,
  })
  try {
    await runAs(alex)('bookings.create', { sessionId: hit.sessionId!, method: 'cash' })
  } catch (error) {
    throw new Error('Self-play fixture stopped with a partial state: Hit with Alex exists without Alex’s booking. Reseed a fresh disposable database.', { cause: error })
  }
  return true
}

export const CHAT_REQUESTS_FIXTURE_OPT_IN = 'disposable-owned-db'

const CHAT_REQUESTS_FORBIDDEN_CREDENTIALS = [
  'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM',
  'APNS_KEY_ID', 'APNS_PRIVATE_KEY', 'APPLE_TEAM_ID', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE_ID',
]

export const CHAT_REQUEST_PLAN = [
  { key: 'lee', fromPhone: '+14155550106', toPhone: '+14155550101', note: 'Hi Alex, I am looking for a hitting partner.' },
  { key: 'maya', fromPhone: '+14155550103', toPhone: '+14155550105', note: 'Hi Dave, I would love to hit sometime.' },
] as const

export const CHAT_REQUEST_LEE_LEVEL = { playsTennis: true, level: { ntrp: 3 } } as const

export function chatRequestsPreflight(env: NodeJS.ProcessEnv = process.env): string[] {
  const failures: string[] = []
  const set = (name: string) => Boolean(env[name]?.trim())
  if (env.NODE_ENV === 'production' || set('STRIPE_SECRET_KEY')) failures.push('dev payments must be enabled')
  if (env.PUSH_MODE?.trim() !== 'off') failures.push('PUSH_MODE=off must be set explicitly')
  if (env.LOG_SINK?.trim() !== 'off') failures.push('LOG_SINK=off must be set explicitly')
  if (env.CHAT_REQUESTS_FIXTURE_OPT_IN?.trim() !== CHAT_REQUESTS_FIXTURE_OPT_IN) failures.push(`CHAT_REQUESTS_FIXTURE_OPT_IN=${CHAT_REQUESTS_FIXTURE_OPT_IN} must be set explicitly for a disposable database you own`)
  try {
    if (!['localhost', '127.0.0.1', '::1'].includes(new URL(env.DATABASE_URL ?? '').hostname.replace(/^\[|\]$/g, ''))) failures.push('DATABASE_URL must be a loopback database')
  } catch {
    failures.push('DATABASE_URL must be a loopback database')
  }
  for (const name of CHAT_REQUESTS_FORBIDDEN_CREDENTIALS) if (set(name)) failures.push(`${name} must not be set`)
  if (env === process.env) {
    if (!devPaymentsEnabled()) failures.push('effective payments mode must be dev')
    if (pushMode() !== 'off') failures.push('effective push mode must be off')
    if (emailMode() !== 'log') failures.push('effective email mode must be log')
    if (smsMode() === 'twilio') failures.push('effective SMS mode must be log or off')
  }
  return failures
}

interface ChatRequestParty { userId: string; phone: string; name: string; username: string }
interface ChatRequestTargets { lee: ChatRequestParty; maya: ChatRequestParty; alex: ChatRequestParty; dave: ChatRequestParty }

const refuse = (why: string): never => { throw new Error(`Fixture refused before any write: ${why}`) }

async function resolveChatRequestTargets(): Promise<ChatRequestTargets> {
  const party = async (phone: string): Promise<ChatRequestParty> => {
    const rows = await db.query<{ userId: string; name: string; username: string; onboarded: boolean; verified: boolean; adult: boolean }>(
      `SELECT id AS "userId", display_name AS name, username, onboarded_at IS NOT NULL AS onboarded, phone_verified_at IS NOT NULL AS verified, adult_confirmed_at IS NOT NULL AS adult FROM users WHERE phone = $1`, [phone])
    if (rows.length !== 1) return refuse(`expected exactly one seeded user for ${phone}, found ${rows.length}. Run the seed first.`)
    const r = rows[0]
    if (!r.onboarded || !r.verified || !r.adult) return refuse(`${r.name} is not an onboarded adult with a verified phone.`)
    return { userId: r.userId, phone, name: r.name, username: r.username }
  }
  return { lee: await party('+14155550106'), maya: await party('+14155550103'), alex: await party('+14155550101'), dave: await party('+14155550105') }
}

const CHAT_REQUEST_IDS = (t: ChatRequestTargets) => [t.lee.userId, t.maya.userId, t.alex.userId, t.dave.userId]

async function levelSnapshot(t: ChatRequestTargets): Promise<Record<string, Record<string, unknown>>> {
  const rows = await db.query<Record<string, unknown> & { userId: string }>(
    `SELECT u.id AS "userId", u.plays_tennis AS "playsTennis", u.find_visibility AS "findVisibility", u.city, p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier
     FROM users u LEFT JOIN players p ON p.id = (SELECT id FROM players WHERE user_id = u.id AND guardian_user_id IS NULL ORDER BY created_at LIMIT 1) WHERE u.id = ANY($1::text[])`, [CHAT_REQUEST_IDS(t)])
  return Object.fromEntries(rows.map(({ userId, ...rest }) => [userId, rest]))
}

async function chatRequestsEmptyFacts(t: ChatRequestTargets): Promise<string[]> {
  const bad: string[] = []
  const one = async (text: string, params: unknown[] = []) => (await db.query<{ n: number }>(text, params))[0].n
  if (await one(`SELECT count(*)::int AS n FROM connection_requests`)) bad.push('connection requests already exist')
  if (await one(`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'connections.request:%'`)) bad.push('a connection request limit counter already exists')
  if (await one(`SELECT count(*)::int AS n FROM devices`)) bad.push('a registered device exists')
  if (await one(`SELECT count(*)::int AS n FROM user_blocks WHERE blocker_user_id = ANY($1::text[]) OR blocked_user_id = ANY($1::text[])`, [CHAT_REQUEST_IDS(t)])) bad.push('a block involves these people')
  if (await one(`SELECT count(*)::int AS n FROM provider_blocks pb JOIN providers p ON p.id = pb.provider_id WHERE p.user_id = ANY($1::text[]) OR pb.user_id = ANY($1::text[])`, [CHAT_REQUEST_IDS(t)])) bad.push('a provider block involves these people')
  for (const [from, to] of [[t.lee, t.alex], [t.maya, t.dave]]) {
    if (await one(`SELECT count(*)::int AS n FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)`, [from.userId, to.userId])) bad.push(`${from.name} is already connected to ${to.name}`)
    const actor = await loadActor(db, from.userId)
    if (!actor || !(await canSee(db, actor, to.userId))) bad.push(`${from.name} cannot see ${to.name}`)
  }
  const lee = await loadActor(db, t.lee.userId)
  const [leeRow] = await db.query<{ playsTennis: boolean | null }>(`SELECT plays_tennis AS "playsTennis" FROM users WHERE id = $1`, [t.lee.userId])
  if (!lee || !lee.needsRatingOrTier || leeRow.playsTennis !== null) bad.push('Lee’s level step is not in its original unanswered state')
  for (const other of [t.maya, t.alex, t.dave]) {
    const a = await loadActor(db, other.userId)
    if (!a || a.next !== 'done' || a.needsRatingOrTier || !a.phoneVerified) bad.push(`${other.name} does not clear the generic command gate`)
  }
  return bad
}

export async function chatRequestsState(t: ChatRequestTargets): Promise<{ state: 'empty' | 'complete' | 'conflict'; reasons: string[] }> {
  const requests = await db.query<{ fromUserId: string; toUserId: string; status: string; note: string | null }>(`SELECT from_user_id AS "fromUserId", to_user_id AS "toUserId", status, note FROM connection_requests`)
  const notifications = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'connection.request'`)
  if (!requests.length && !notifications[0].n) {
    const reasons = await chatRequestsEmptyFacts(t)
    return { state: reasons.length ? 'conflict' : 'empty', reasons }
  }
  const expected = [[t.lee, t.alex, CHAT_REQUEST_PLAN[0].note], [t.maya, t.dave, CHAT_REQUEST_PLAN[1].note]] as const
  const exact = requests.length === 2 && expected.every(([from, to, note]) => requests.filter((r) => r.fromUserId === from.userId && r.toUserId === to.userId && r.status === 'pending' && r.note === note).length === 1)
  return exact ? { state: 'complete', reasons: [] } : { state: 'conflict', reasons: ['connection requests or their notifications exist that are not exactly this fixture'] }
}

export async function chatRequestsReport() {
  const t = await resolveChatRequestTargets()
  const actor = async (p: ChatRequestParty) => (await loadActor(db, p.userId))!
  const view = async (p: ChatRequestParty) => {
    const r = await runAs(await actor(p))('connections.requests', {})
    return {
      incoming: r.incoming.map((x) => ({ requestId: x.requestId, name: x.person.name, username: x.person.username, roleLabel: x.person.roleLabel, city: x.person.city, photoUrl: x.person.photoUrl, note: x.note })),
      outgoing: r.outgoing.map((x) => ({ requestId: x.requestId, name: x.person.name, username: x.person.username })),
    }
  }
  const requests = await db.query<{ requestId: string; from: string; to: string; status: string; note: string | null }>(
    `SELECT r.id AS "requestId", r.from_user_id AS "from", r.to_user_id AS "to", r.status, r.note FROM connection_requests r ORDER BY r.created_at, r.id`)
  const notifications = await db.query<{ userId: string; dedupeKey: string | null; email: string; sms: string; push: string }>(
    `SELECT user_id AS "userId", dedupe_key AS "dedupeKey", email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE kind = 'connection.request' ORDER BY user_id`)
  const limits = await db.query<{ key: string; count: number }>(`SELECT key, count FROM rate_limits WHERE key LIKE 'connections.request:%' ORDER BY key`)
  const [{ devices }] = await db.query<{ devices: number }>(`SELECT count(*)::int AS devices FROM devices`)
  const [{ connections }] = await db.query<{ connections: number }>(`SELECT count(*)::int AS connections FROM connections`)
  return {
    people: t, requests, notifications, limits, devices, connections, levels: await levelSnapshot(t),
    alex: await view(t.alex), dave: await view(t.dave), lee: await view(t.lee), maya: await view(t.maya),
  }
}

type ChatRequestsReport = Awaited<ReturnType<typeof chatRequestsReport>>

export function assertChatRequestsReport(r: ChatRequestsReport, ids?: { lee: string; maya: string }): void {
  const bad = (why: string): never => { throw new Error(`The requests do not read back exactly (${why}). Nothing is repaired or replayed.`) }
  const { lee, maya, alex, dave } = r.people
  const expected = [{ from: lee, to: alex, note: CHAT_REQUEST_PLAN[0].note, city: 'Oakland', sender: r.alex, recipient: r.lee }, { from: maya, to: dave, note: CHAT_REQUEST_PLAN[1].note, city: 'Fremont', sender: r.dave, recipient: r.maya }]
  if (r.requests.length !== 2) bad('request row count')
  for (const e of expected) {
    const row = r.requests.filter((x) => x.from === e.from.userId && x.to === e.to.userId)
    if (row.length !== 1 || row[0].status !== 'pending' || row[0].note !== e.note) bad(`request ${e.from.name} to ${e.to.name}`)
    if (ids && row[0].requestId !== ids[e.from === lee ? 'lee' : 'maya']) bad('request id differs from the one just created')
    const inbox = e.sender.incoming
    if (inbox.length !== 1 || e.sender.outgoing.length !== 0) bad(`${e.to.name} inbox counts`)
    const x = inbox[0]
    if (x.requestId !== row[0].requestId || x.name !== e.from.name || x.username !== e.from.username || x.roleLabel !== PLAYERS_COPY.roles.player || x.city !== e.city || x.photoUrl !== null || x.note !== e.note) bad(`${e.to.name} projected row`)
    const out = e.recipient
    if (out.outgoing.length !== 1 || out.incoming.length !== 0 || out.outgoing[0].requestId !== row[0].requestId || out.outgoing[0].name !== e.to.name || out.outgoing[0].username !== e.to.username) bad(`${e.from.name} outgoing row`)
    const note = r.notifications.filter((n) => n.userId === e.to.userId)
    if (note.length !== 1 || note[0].dedupeKey !== `connection.request:${row[0].requestId}` || note[0].email !== 'pending' || note[0].sms !== 'pending' || note[0].push !== 'pending') bad(`${e.to.name} notification`)
  }
  if (r.notifications.length !== 2) bad('notification count')
  if (r.limits.length !== 2 || !r.limits.every((l) => l.count === 1) || !r.limits.some((l) => l.key === `connections.request:${lee.userId}`) || !r.limits.some((l) => l.key === `connections.request:${maya.userId}`)) bad('rate limit counters')
  if (r.devices !== 0) bad('devices')
  if (r.levels[lee.userId].playsTennis !== true || r.levels[lee.userId].ntrp !== 3) bad('Lee’s level')
}

export async function seedChatRequestsFixture(): Promise<boolean> {
  const refused = chatRequestsPreflight()
  if (refused.length) throw new Error(`Fixture refused before any write: ${refused.join('; ')}`)
  if (paymentsMode() !== 'dev') throw new Error('Seed data is for local development only.')
  const t = await resolveChatRequestTargets()
  const { state, reasons } = await chatRequestsState(t)
  if (state === 'conflict') throw new Error(`Fixture refused before any write: ${reasons.join('; ')}. Nothing is repaired or replayed.`)
  if (state === 'complete') {
    assertChatRequestsReport(await chatRequestsReport())
    return false
  }
  const before = await levelSnapshot(t)
  const answered = await runAs((await loadActor(db, t.lee.userId))!)('account.setLevel', { ...CHAT_REQUEST_LEE_LEVEL })
  if (!answered || !answered.phoneVerified || answered.next !== 'done' || answered.needsRatingOrTier) throw new Error('Lee does not clear the generic command gate after the level step. Nothing is repaired or replayed.')
  const afterLevel = await levelSnapshot(t)
  for (const id of CHAT_REQUEST_IDS(t)) {
    const expected = id === t.lee.userId ? { ...before[id], playsTennis: true, ntrp: 3 } : before[id]
    if (JSON.stringify(afterLevel[id]) !== JSON.stringify(expected)) throw new Error('The level step changed more than Lee’s own level. Nothing is repaired or replayed.')
  }
  const ids: { lee: string; maya: string } = { lee: '', maya: '' }
  for (const step of CHAT_REQUEST_PLAN) {
    const from = step.key === 'lee' ? t.lee : t.maya
    const to = step.key === 'lee' ? t.alex : t.dave
    const sent = await runAs((await loadActor(db, from.userId))!)('connections.request', { userId: to.userId, note: step.note })
    if (sent.state !== 'sent') throw new Error('A request did not report sent. Nothing is repaired or replayed.')
    ids[step.key] = sent.requestId
  }
  assertChatRequestsReport(await chatRequestsReport(), ids)
  return true
}

export const SEEDED = `Seeded. Sign in at /login with the number and the password ${DEV_PASSWORD} (or the code 000000):
  (415) 555-0101  Alex Rivera  coach (payouts connected, safety verified)
  (415) 555-0102  Sam Okafor   paid hitting partner
  (415) 555-0103  Maya Chen    player, booked into the clinic, messaging Alex
  (415) 555-0104  Sarah Patel  player, parent of Ava and Ravi
  (415) 555-0105  Dave Kim     parent of Mia, Noah and Leo
  (415) 555-0106  Lee Park     plays but hasn't added a rating or level yet (the level step)
  (415) 555-0107  Ken Ito      parent of Kai and Ren
  (415) 555-0108  Nico Newbie  signed up but hasn't finished setup (the setup page)
  (415) 555-0109  Olivia Martinez  Alex's past student (one lesson 12 days ago)`
