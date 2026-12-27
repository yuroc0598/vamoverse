import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, formatDateTime, todayIn } from '@/lib/time'
import { loadActor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const NY = 'America/New_York'
const y = new Date().getUTCFullYear()

async function busyParentCoach() {
  const alex = await makeProvider('Alex Rivera')
  await connectPayouts(alex)
  await verifySafety(alex)
  await as(alex)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeProvider('Dave Kim')
  await verifySafety(dave)
  await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [dave.playerId])
  const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const own = await makeSeries(alex, { title: 'Adult Clinic', capacity: 4, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(5), startTime: '17:00', repeatWeekdays: null })
  const kids = await makeSeries(alex, { title: 'Junior Clinic', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 2500, startDate: daysFromToday(5), startTime: '17:30', repeatWeekdays: null })
  const teach = await makeSeries(dave, { title: 'Dave’s Group', capacity: 6, startDate: daysFromToday(6), startTime: '09:00', repeatWeekdays: null })
  const ownBooking = (await as(dave)('bookings.create', { sessionId: own.sessionIds[0], method: 'cash' })).booking
  const miaBooking = (await as(dave)('bookings.create', { sessionId: kids.sessionIds[0], playerIds: [mia], method: 'venmo', requestId: 'req-mia-step2' })).bookings[0]
  return { alex, dave: (await loadActor(db, dave.userId))!, mia, own, kids, teach, ownBooking, miaBooking }
}

describe('calendar.list', () => {
  it('shows everything across roles, with chips, colours, pay tags, a clash line, the device’s zone and the page to open', async () => {
    const r = await busyParentCoach()
    const from = todayIn(NY)
    const list = await as(r.dave)('calendar.list', { from, to: addDays(from, 13), timezone: NY })
    expect(list.chips).toEqual([
      { key: 'all', label: 'All', color: null }, { key: 'teach', label: 'I teach', color: 0 }, { key: 'me', label: 'I play', color: 1, photoUrl: null }, { key: r.mia, label: 'Mia', color: 2, photoUrl: null },
    ])
    const byPath = new Map(list.items.map((i) => [i.path, i]))
    const mine = byPath.get(`/b/${r.ownBooking.id}`)!
    const kid = byPath.get(`/b/${r.miaBooking.id}`)!
    const teach = byPath.get(`/sessions/${r.teach.sessionIds[0]}`)!
    expect(mine).toMatchObject({ kind: 'group', title: 'Adult Clinic', who: 'Alex Rivera', whose: { key: 'me', color: 1 }, pay: { key: 'pay_at_court', label: 'Pay at court' }, timeText: '8:00 – 9:00 PM', zoneNote: '5–6 PM Pacific Time', clash: 'Clashes with Mia’s group lesson at 8:30 PM' })
    expect(kid).toMatchObject({ who: 'Mia · Alex Rivera', whose: { key: r.mia, label: 'Mia', color: 2 }, pay: { key: 'not_paid', label: 'Not paid' }, clash: 'Clashes with your group lesson at 8 PM' })
    expect(teach).toMatchObject({ title: 'Dave’s Group', whose: { key: 'teach', color: 0 }, pay: null, clash: null })
    expect(list.empty).toBeNull()
  })

  it('gives only a guardian’s child chips the child’s existing photo path, never a role chip, another viewer, a removed child or a coach chip — coach items may carry an active client’s photo', async () => {
    const r = await busyParentCoach()
    const photo = '/api/photos/pho_cccccccccccccccccccccccccccccccc'
    await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1`, [r.mia, photo])
    const second = (await as(r.dave)('family.addJunior', { displayName: 'Zed Kim', birthDate: `${y - 8}-05-05`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const gone = (await as(r.dave)('family.addJunior', { displayName: 'Old Kim', birthDate: `${y - 9}-06-06`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await db.query(`UPDATE players SET avatar_url = '/api/photos/pho_dddddddddddddddddddddddddddddddd', removed_at = now() WHERE id = $1`, [gone])
    const from = todayIn(NY)
    const range = { from, to: addDays(from, 13), timezone: NY }
    const mine = await as(r.dave)('calendar.list', range)
    const chip = (key: string) => mine.chips.find((c) => c.key === key) as Record<string, unknown> | undefined
    expect(chip(r.mia)).toEqual({ key: r.mia, label: 'Mia', color: 2, photoUrl: photo })
    expect(chip(second)).toEqual({ key: second, label: 'Zed', color: 3, photoUrl: null })
    expect(chip(gone)).toBeUndefined()
    // B2/CTO-A(4): the viewer's own me-chip may carry their avatar (null here —
    // Dave has none); role chips never do.
    for (const key of ['all', 'teach']) expect(chip(key) && 'photoUrl' in chip(key)!).toBeFalsy()
    expect(chip('me')).toEqual({ key: 'me', label: 'I play', color: 1, photoUrl: null })
    expect(mine.items.every((i) => !('photoUrl' in i.whose))).toBe(true)
    expect(JSON.stringify(mine)).not.toContain('pho_dddd')
    // B2/CTO-A(1): the guardian's own kid photo IS served on her row; the
    // removed child's photo never appears anywhere.
    expect(mine.items.find((i) => (i as { whose: { key: string } }).whose.key === r.mia && (i as { who: string }).who.startsWith('Mia'))).toMatchObject({ photoUrl: photo })
    await db.query(`INSERT INTO clients (id, provider_id, player_id, status) VALUES ('cli_chip', $1, $2, 'active') ON CONFLICT DO NOTHING`, [r.alex.providerId, r.mia]).catch(() => undefined)
    const coach = await as(r.alex)('calendar.list', range)
    expect(coach.chips.some((c) => 'photoUrl' in c)).toBe(false)
    const junior = coach.items.filter((i) => i.title === 'Junior Clinic')
    expect(junior.length).toBeGreaterThan(0)
    for (const item of junior) expect(item.photoUrl).toBe(photo)
    for (const item of coach.items.filter((i) => i.title !== 'Junior Clinic')) expect(item.photoUrl ?? null).toBeNull()
    const stranger = await makeUser('Stranger Danger')
    const theirs = await as(stranger)('calendar.list', range)
    expect(JSON.stringify(theirs)).not.toContain(photo)
    expect(theirs.chips).toEqual([])
    const loner = await makeUser('No Kids')
    expect((await as(loner)('calendar.list', range)).chips).toEqual([])
  })

  it('labels the teach chip Paid hitting only for a hitting-only provider and keeps its key, colour and items', async () => {
    const alex = await makeProvider('Alex Rivera')
    await connectPayouts(alex)
    await verifySafety(alex)
    const sam = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await verifySafety(sam)
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [sam.playerId])
    const alexSession = await makeSeries(alex, { title: 'Adult Clinic', capacity: 4, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(3), startTime: '17:00', repeatWeekdays: null })
    const samSession = await makeSeries(sam, { kind: 'hitting', title: 'Paid hitting', capacity: 1, methods: ['cash'], priceCents: 6000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null })
    await as(sam)('bookings.create', { sessionId: alexSession.sessionIds[0], method: 'cash' })
    const from = todayIn(NY)
    const samList = await as(sam)('calendar.list', { from, to: addDays(from, 13), timezone: NY })
    expect(samList.chips).toEqual([{ key: 'all', label: 'All', color: null }, { key: 'teach', label: 'Paid hitting', color: 0 }, { key: 'me', label: 'I play', color: 1, photoUrl: null }])
    // 79-1: unbooked 1:1 time is Availability, not agenda — the open hitting
    // slot stays out of the list until somebody books it.
    expect(samList.items.find((i) => i.path === `/sessions/${samSession.sessionIds[0]}`)).toBeUndefined()
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [alex.playerId])
    await as(alex)('bookings.create', { sessionId: samSession.sessionIds[0], method: 'cash' })
    const samList2 = await as(sam)('calendar.list', { from, to: addDays(from, 13), timezone: NY })
    expect(samList2.items.find((i) => i.path === `/sessions/${samSession.sessionIds[0]}`)).toMatchObject({ whose: { key: 'teach', label: 'Paid hitting', color: 0 } })
    const alexList = await as(alex)('calendar.list', { from, to: addDays(from, 13), timezone: NY })
    expect(alexList.chips).toEqual([{ key: 'all', label: 'All', color: null }, { key: 'teach', label: 'I teach', color: 0 }, { key: 'me', label: 'I play', color: 1, photoUrl: null }])
  })

  it('includes invites and requests, with a status line', async () => {
    const r = await busyParentCoach()
    const { sessionIds: [privateId] } = await makeSeries(r.alex, { kind: 'private', title: 'Private lesson', capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(8), startTime: '10:00', repeatWeekdays: null })
    await as(r.alex)('bookings.addPlayer', { sessionId: privateId, playerId: r.dave.playerId } as never).catch(async () => {
      await db.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents)
        SELECT 'bkg_invite1', s.id, s.offering_id, s.provider_id, $2, 'Dave Kim', $3, 'invited', 'cash', s.price_cents FROM sessions s WHERE s.id = $1`, [privateId, r.dave.playerId, r.dave.userId])
    })
    const from = todayIn(NY)
    const items = (await as(r.dave)('calendar.list', { from, to: addDays(from, 13), timezone: NY })).items
    expect(items.find((i) => i.title === 'Private lesson')).toMatchObject({ status: { key: 'invited', label: 'Invited' } })
  })

  it('refuses more than 366 days, says what to do when there is nothing at all, and points to the next date', async () => {
    const r = await busyParentCoach()
    const from = todayIn(NY)
    await expect(as(r.dave)('calendar.list', { from, to: addDays(from, 400), timezone: NY })).rejects.toMatchObject({ details: { reason: 'range_invalid' } })
    const soon = await as(r.dave)('calendar.list', { from, to: addDays(from, 1), timezone: NY })
    expect(soon).toMatchObject({ items: [], empty: null, nextDate: daysFromToday(5) })
    const nobody = await makeUser('New Player')
    expect((await as(nobody)('calendar.list', { from, to: addDays(from, 6), timezone: NY })).empty).toEqual({ text: 'Nothing booked yet.', action: { label: 'Find a coach', path: '/find' } })
    const coach = await makeProvider('New Coach')
    expect((await as(coach)('calendar.list', { from, to: addDays(from, 6), timezone: NY })).empty).toEqual({ text: 'Add your first lesson time.', action: { label: 'Add your first lesson time', path: '/offerings/new' } })
  })
})

describe('calendar.list review fixes', () => {
  it('two kids in the same lesson don’t clash with each other', async () => {
    const r = await busyParentCoach()
    const leo = (await as(r.dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const pair = await makeSeries(r.alex, { title: 'Kids Group', audience: 'all', capacity: 6, methods: ['venmo'], priceCents: 2500, startDate: daysFromToday(9), startTime: '16:00', repeatWeekdays: null })
    await as(r.dave)('bookings.create', { sessionId: pair.sessionIds[0], playerIds: [r.mia, leo], method: 'venmo', requestId: 'req-pair-step2' })
    const from = todayIn(NY)
    const items = (await as(r.dave)('calendar.list', { from, to: addDays(from, 13), timezone: NY })).items.filter((i) => i.title === 'Kids Group')
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.clash)).toEqual([null, null])
  })

  it('with no zone passed or saved, uses the coach’s own zone, then the zone of the nearest booking', async () => {
    const r = await busyParentCoach()
    await db.query(`UPDATE providers SET timezone = 'America/Chicago' WHERE id = $1`, [r.dave.providerId])
    const from = todayIn('America/Chicago')
    const teach = (await as(r.dave)('calendar.list', { from, to: addDays(from, 13) })).items.find((i) => i.path === `/sessions/${r.teach.sessionIds[0]}`)!
    expect(teach).toMatchObject({ timeText: '11:00 AM – 12:00 PM' })
    const sam = await makeUser('Sam Park')
    await as(sam)('bookings.create', { sessionId: r.own.sessionIds[0], method: 'cash' })
    const own = (await as(sam)('calendar.list', { from, to: addDays(from, 13) })).items[0]
    expect(own).toMatchObject({ timeText: '5:00 – 6:00 PM', zoneNote: null })
  })
})

describe('a removed student comes back when the coach books them again', () => {
  it('adding them to a lesson or their accepting a For invite makes them a student again; sending the invite alone doesn’t', async () => {
    const r = await busyParentCoach()
    const sam = await makeUser('Sam Park')
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [sam.playerId])
    await as(sam)('bookings.create', { sessionId: r.own.sessionIds[0], method: 'cash' })
    const status = async () => (await db.query<{ status: string }>(`SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [r.alex.providerId, sam.playerId]))[0].status
    const remove = () => as(r.alex)('clients.update', { playerId: sam.playerId, status: 'archived' })
    await remove()
    const made = await as(r.alex)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(10), startTime: '08:00', durationMinutes: 60, holidays: 'keep', forPlayerId: sam.playerId } as never)
    expect(await status()).toBe('archived')
    const extra = await makeSeries(r.alex, { title: 'Extra', capacity: 4, startDate: daysFromToday(11), startTime: '08:00', repeatWeekdays: null })
    await as(r.alex)('bookings.addPlayer', { sessionId: extra.sessionIds[0], playerId: sam.playerId })
    expect(await status()).toBe('active')
    await remove()
    await as(sam)('bookings.acceptInvite', { bookingId: made.booking!.id })
    expect(await status()).toBe('active')
  })
})

describe('todo.list', () => {
  it('a coach’s move asks the family once; OK clears the card and the booking page', async () => {
    const r = await busyParentCoach()
    await as(r.alex)('sessions.move', { sessionId: r.own.sessionIds[0], startTime: '15:00' })
    const todo = await as(r.dave)('todo.list', {})
    const card = todo.cards.find((c) => c.kind === 'move_ok')!
    const [moved] = await db.query<{ at: Date; tz: string }>(
      `SELECT s.starts_at AS at, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [r.own.sessionIds[0]])
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: moved.tz, weekday: 'long' }).format(new Date(moved.at))
    expect(card).toMatchObject({ badge: true, text: `Alex moved your ${weekday} group to 5 \u2192 3 PM ${formatDateTime(moved.at, moved.tz, { hour: undefined, minute: undefined })}.`, path: `/b/${r.ownBooking.id}` })
    expect(card.actions.map((a) => [a.label, a.command ?? a.path])).toEqual([['OK', 'bookings.moveAnswer'], ['Can’t make it', `/b/${r.ownBooking.id}`]])
    expect((await as(r.dave)('bookings.get', { bookingId: r.ownBooking.id })).moveAsk).toMatchObject({ okLabel: 'OK', cantLabel: 'Can’t go', text: expect.stringMatching(/^Alex moved your Adult Clinic from [A-Z][a-z]{2} 5 to 3 PM\.$/) })
    expect(todo.badge).toBe(todo.cards.filter((c) => c.badge).length)
    await as(r.dave)(card.actions[0].command as never, card.actions[0].input as never)
    expect((await as(r.dave)('todo.list', {})).cards.find((c) => c.kind === 'move_ok')).toBeUndefined()
    expect((await as(r.dave)('bookings.get', { bookingId: r.ownBooking.id })).moveAsk).toBeNull()
  })

  it('“Pay” cards count like every other card, a cash lesson still to come is not one; a Venmo claim gives the coach Got it / Remind that work as they are', async () => {
    const r = await busyParentCoach()
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [r.kids.sessionIds[0]])
    const todo = await as(r.dave)('todo.list', {})
    const pay = todo.cards.filter((c) => c.kind === 'pay')
    expect(pay.length).toBeGreaterThan(0)
    expect(pay.every((c) => c.badge && (c.actions[0].label === 'Open' || /^Pay \$\d/.test(c.actions[0].label)))).toBe(true)
    expect(todo.badge).toBe(todo.cards.length)
    expect(pay.every((c) => !/Venmo|Zelle|Cash|Card$/.test(c.detail ?? ''))).toBe(true)
    await as(r.dave)('bookings.markSent', { bookingId: r.miaBooking.id, method: 'venmo' })
    const coach = await as(r.alex)('todo.list', {})
    const claim = coach.cards.find((c) => c.kind === 'claim')!
    expect(claim).toMatchObject({ badge: true, text: expect.stringMatching(/Venmo/) })
    expect(claim.actions.map((a) => a.label)).toEqual(['Got it', 'Remind'])
    await as(r.alex)(claim.actions[0].command as never, claim.actions[0].input as never)
    expect((await as(r.alex)('todo.list', {})).cards.find((c) => c.kind === 'claim')).toBeUndefined()
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE id = $1`, [r.miaBooking.id]))[0].p).toBe('paid_external')
  })

  it('puts the coach’s own first name and photo on the family’s person-led cards, and only the payer’s first name, never a child’s photo, on the coach’s claim', async () => {
    const r = await busyParentCoach()
    await db.query(`UPDATE users SET avatar_url = '/api/photos/alex.jpg' WHERE id = $1`, [r.alex.userId])
    await db.query(`UPDATE players SET avatar_url = '/api/photos/mia.jpg' WHERE id = $1`, [r.mia])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [r.kids.sessionIds[0]])
    await as(r.alex)('sessions.move', { sessionId: r.own.sessionIds[0], startTime: '15:00' })
    const family = await as(r.dave)('todo.list', {})
    const personLed = family.cards.filter((c) => c.kind === 'pay' || c.kind === 'move_ok')
    expect(personLed.map((c) => c.kind).sort()).toEqual(['move_ok', 'pay'])
    for (const card of personLed) expect(card.person).toEqual({ name: 'Alex', photoUrl: '/api/photos/alex.jpg' })
    const [movedSession] = await db.query<{ at: Date; tz: string }>(
      `SELECT s.starts_at AS at, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [r.own.sessionIds[0]])
    const movedWeekday = new Intl.DateTimeFormat('en-US', { timeZone: movedSession.tz, weekday: 'long' }).format(new Date(movedSession.at))
    expect(family.cards.find((c) => c.kind === 'move_ok')!.text).toBe(`Alex moved your ${movedWeekday} group to 5 \u2192 3 PM ${formatDateTime(movedSession.at, movedSession.tz, { hour: undefined, minute: undefined })}.`)
    await as(r.dave)('bookings.markSent', { bookingId: r.miaBooking.id, method: 'venmo' })
    const coach = await as(r.alex)('todo.list', {})
    const claim = coach.cards.find((c) => c.kind === 'claim')!
    expect(claim.person).toEqual({ name: 'Dave', photoUrl: null })
    const [kday] = await db.query<{ startsAt: Date; timezone: string }>(`SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [r.kids.sessionIds[0]])
    const kLabel = new Intl.DateTimeFormat('en-US', { timeZone: kday.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(kday.startsAt))
    expect(claim.text).toBe(`Dave Kim says they paid $25 by Venmo for Mia’s Junior Clinic on ${kLabel}.`)
    expect(JSON.stringify([family, coach])).not.toContain('photos/mia.jpg')
  })

  it('gives a connected parent’s claim the parent’s own photo and never the child’s, even when the parent and the child have the same name', async () => {
    const r = await busyParentCoach()
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' WHERE id = $1`, [r.dave.userId])
    const twin = (await as(r.dave)('family.addJunior', { displayName: 'Dave Kim', birthDate: `${y - 9}-04-04`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await db.query(`UPDATE players SET avatar_url = '/api/photos/pho_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' WHERE id = $1`, [twin])
    const session = await makeSeries(r.alex, { title: 'Twin Clinic', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 2500, startDate: daysFromToday(5), startTime: '19:00', repeatWeekdays: null })
    const booked = (await as(r.dave)('bookings.create', { sessionId: session.sessionIds[0], playerIds: [twin], method: 'venmo', requestId: 'req-twin-step2' })).bookings[0]
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [session.sessionIds[0]])
    await as(r.dave)('bookings.markSent', { bookingId: booked.id, method: 'venmo' })
    await db.query(`INSERT INTO clients (id, provider_id, player_id, status) SELECT 'cli_twin', $1, $2, 'active' WHERE NOT EXISTS (SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2)`, [r.alex.providerId, twin]).catch(() => undefined)
    const claim = (await as(r.alex)('todo.list', {})).cards.find((c) => c.kind === 'claim' && c.text.includes('Twin Clinic'))!
    const [sday] = await db.query<{ startsAt: Date; timezone: string }>(`SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [session.sessionIds[0]])
    const dayLabel = new Intl.DateTimeFormat('en-US', { timeZone: sday.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(sday.startsAt))
    expect(claim.text).toBe(`Dave Kim says they paid $25 by Venmo for Dave’s Twin Clinic on ${dayLabel}.`)
    expect(claim.person).toEqual({ name: 'Dave', photoUrl: '/api/photos/pho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    expect(JSON.stringify(claim)).not.toContain('pho_bbbb')
    const { readFileSync } = await import('fs')
    const source = readFileSync('src/server/modules/payments/claims-list.ts', 'utf8')
    expect(source.match(/CASE WHEN pl\.guardian_user_id IS NULL AND pl\.user_id = (b|r)\.booked_by_user_id THEN \$\{COACH_PHOTO_SQL\('\$1', 'pl'\)\} END AS "photoUrl"/g)).toHaveLength(2)
  })

  it('after a lesson ends the coach gets “Who came?”; All came marks everyone in one step', async () => {
    const r = await busyParentCoach()
    await db.query(`UPDATE sessions SET starts_at = now() - interval '90 minutes', ends_at = now() - interval '30 minutes' WHERE id = $1`, [r.own.sessionIds[0]])
    const card = (await as(r.alex)('todo.list', {})).cards.find((c) => c.kind === 'attendance')!
    expect(card.actions.map((a) => [a.label, a.command ?? a.path])).toEqual([['Everyone came', 'attendance.everyoneCame'], ['Attendance', `/sessions/${r.own.sessionIds[0]}`]])
    expect(await as(r.alex)(card.actions[0].command as never, card.actions[0].input as never)).toEqual({ marked: 1, message: 'Marked 1 as there.' })
    expect(await db.query(`SELECT status FROM bookings WHERE id = $1`, [r.ownBooking.id])).toEqual([{ status: 'attended' }])
    expect((await as(r.alex)('todo.list', {})).cards.find((c) => c.kind === 'attendance')).toBeUndefined()
    await expect(as(r.alex)('attendance.everyoneCame', { sessionId: r.kids.sessionIds[0] })).rejects.toMatchObject({ details: { reason: 'not_started' } })
  })
})

describe('tabs, the + menu, the Me page and account settings', () => {
  it('gives each person their tabs and the coach’s + menu', async () => {
    const r = await busyParentCoach()
    const me = (await as(r.dave)('account.me', {}))!
    expect(me.tabs.map((t) => [t.key, t.label, t.path])).toEqual([['calendar', 'Calendar', '/calendar'], ['chat', 'Chat', '/messages'], ['find', 'Find', '/find'], ['me', 'Me', '/me']])
    expect(me.add).toEqual([{ key: 'lesson', label: 'Lesson', path: '/offerings/new' }, { key: 'camp', label: 'Camp', path: '/events/new' }])
    const player = (await as(await makeUser('Sam Park'))('account.me', {}))!
    expect(player.tabs.map((t) => t.key)).toEqual(['calendar', 'chat', 'find', 'me'])
    expect(player.add).toEqual([])
    const hitter = await makeProvider('Hit Partner')
    await db.query(`UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1`, [hitter.providerId])
    const h = (await as(hitter)('account.me', {}))!
    expect(h.tabs.map((t) => t.key)).toEqual(['calendar', 'chat', 'find', 'me'])
    expect(h.add).toEqual([{ key: 'lesson', label: 'Lesson', path: '/offerings/new?kind=hitting' }])
  })

  it('saves the time zone, and email notifications only work with an email saved', async () => {
    const sam = await makeUser('Sam Park')
    await db.query(`UPDATE users SET email = NULL WHERE id = $1`, [sam.userId])
    await expect(as(sam)('account.update', { timezone: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'bad_request' })
    await as(sam)('account.update', { timezone: NY })
    expect(await as(sam)('account.get', {})).toMatchObject({ timezone: NY, emailNotifications: { available: false, on: false, hint: 'Add an email to get emails.' } })
    await expect(as(sam)('account.update', { notifyEmail: true })).rejects.toMatchObject({ details: { reason: 'email_required' } })
    await as(sam)('account.update', { email: 'sam@example.com', notifyEmail: true })
    expect((await as(sam)('account.get', {})).emailNotifications).toEqual({ available: true, on: true, hint: null })
    await as(sam)('account.update', { email: null })
    expect((await as(sam)('account.get', {})).emailNotifications).toMatchObject({ available: false, on: false })
  })

  it('shows Home courts, gap and cancel details on the coaching settings rows', async () => {
    const coach = await makeProvider('Detail Coach')
    await as(coach)('courts.save', { name: 'Fremont Tennis Center' })
    await as(coach)('courts.save', { name: 'Central Park Courts' })
    await db.query(`UPDATE providers SET gap_minutes = 15, cancel_window_hours = 24, late_cancel_fee_pct = 100 WHERE id = $1`, [coach.providerId])
    const rows = (await as(coach)('me.get', {})).groups.find((g) => g.key === 'settings')!.rows
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(byKey.homeCourts.detail).toBe('Fremont Tennis Center, Central Park Courts')
    expect(byKey.coachGap.detail).toBe('15 min')
    expect(byKey.cancelRules.detail).toBe('Free up to 24 hours before · Full late fee')
    const fresh = await makeProvider('Fresh Coach')
    const freshRows = (await as(fresh)('me.get', {})).groups.find((g) => g.key === 'settings')!.rows
    const freshByKey = Object.fromEntries(freshRows.map((r) => [r.key, r]))
    expect(freshByKey.homeCourts.detail).toBeNull()
    expect(freshByKey.coachGap.detail).toBe('0 min')
    expect(freshByKey.cancelRules.detail).toBe('Free up to 24 hours before · Half late fee')
  })

  it('returns the Me page as five groups, with no Plan row', async () => {
    const r = await busyParentCoach()
    const page = await as(r.dave)('me.get', {})
    expect(page.groups.map((g) => g.key)).toEqual(['you', 'family', 'money', 'coaching', 'settings'])
    expect(page.groups[0].rows.map((x) => x.title)).toEqual(['Dave Kim', 'Public page', 'Share'])
    expect(page.groups[0].rows[1].path).toBe('/me/public')
    expect(page.groups[1].rows.map((x) => [x.title, x.path])).toEqual([['Mia Kim', `/settings/family#${r.mia}`], ['Add your child', '/settings/family#add']])
    const students = (await as(r.dave)('clients.list', { booked: true, includeArchived: true })).length
    expect(page.groups[3].rows.map((x) => [x.title, x.path])).toEqual([
      ['Sessions', '/sessions'], [`Students · ${students}`, '/students'], ['Packages', '/settings/payouts'], ['Prices', '/me/prices'], ['Cancellation rules', '/me/cancel-rules'],
    ])
    expect(page.groups[4].rows.map((x) => x.title)).toEqual(['Notifications', 'Calendar sync', 'Account', 'Home courts', 'Time between lessons', 'Cancellation rules', 'Sign out', 'Delete account'])
    expect(page.groups[4].rows.map((x) => x.path)).toEqual(['/settings/account#notifications', '/settings/calendar', '/settings/account#account', '/settings/coaching/courts', '/settings/coaching/gap', '/me/cancel-rules', null, '/settings/account#delete'])
    expect(page.groups[2].rows).toEqual([expect.objectContaining({ key: 'money', title: 'Money', path: '/money', detail: expect.stringMatching(/in the last 30 days|Set up how you get paid/) })])
    expect(page.groups[1].rows[0].detail).toBe('Green ball')
    expect(JSON.stringify(page)).not.toMatch(/Plan/)
    const player = await as(await makeUser('Sam Park'))('me.get', {})
    expect(player.groups.map((g) => g.key)).toEqual(['you', 'money', 'coaching', 'settings'])
    expect(player.groups[2].rows).toEqual([
      expect.objectContaining({ key: 'sessions', title: 'Sessions', path: '/sessions' }),
      expect.objectContaining({ key: 'start', title: 'Start coaching' }),
    ])
    expect(player.groups[3].rows.map((x) => [x.title, x.path])[0]).toEqual(['Add your child', '/settings/family#add'])
    expect(player.groups[3].rows.map((x) => x.title)).toEqual(['Add your child', 'Notifications', 'Calendar sync', 'Account', 'Sign out', 'Delete account'])
    const hitter = await makeProvider('Hit Partner')
    await db.query(`UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1`, [hitter.providerId])
    const rows = (await as(hitter)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(rows.slice(0, 2).map((x) => [x.title, x.path])).toEqual([['Sessions', '/sessions'], ['Players · 0', '/students']])
    expect(rows.some((x) => x.path === '/crew')).toBe(false)
  })
})
