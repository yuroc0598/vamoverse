import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { blockUser } from '@/server/modules/clients/blocks'
import { PHOTO_USER_OK } from '@/server/modules/users/photo-policy'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const photo = (c: string) => `/api/photos/pho_${c.repeat(32)}`
const PHOTO = { sarah: photo('a'), dave: photo('b'), mia: photo('c'), sam: photo('d'), stranger: photo('e'), twin: photo('f'), kid2: photo('1') }
const setPhoto = (userId: string, url: string) => db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [userId, url])
const cards = async (who: Actor) => (await as(who)('todo.list', {})).cards
const claimCard = async (who: Actor, title: string) => (await cards(who)).find((c) => c.kind === 'claim' && c.text.includes(title))!

async function world() {
  const alex = await makeProvider('Alex Rivera')
  await connectPayouts(alex)
  await verifySafety(alex)
  await as(alex)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com' })
  const [sarah, dave, sam, olive] = await Promise.all([makeUser('Sarah Patel'), makeUser('Dave Kim'), makeUser('Sam Okafor'), makeUser('Olive Quinn')])
  await Promise.all([[sarah, PHOTO.sarah], [dave, PHOTO.dave], [sam, PHOTO.sam]].map(([u, p]) => setPhoto((u as Actor).userId, p as string)))
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [mia, noah] = [await kid('Mia Kim'), await kid('Noah Kim')]
  await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1`, [mia, PHOTO.mia])
  await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1`, [noah, PHOTO.kid2])
  const open = (title: string, over: Record<string, unknown> = {}) => makeSeries(alex, { title, audience: 'all', capacity: 4, methods: ['venmo', 'zelle'], priceCents: 3000, startDate: daysFromToday(5), startTime: '17:00', repeatWeekdays: null, ...over })
  return { alex, sarah, dave, sam, olive, mia, noah, open }
}

async function claim(who: Actor, sessionId: string, playerIds: string[] | undefined, method: 'venmo' | 'zelle' = 'venmo') {
  const booked = await as(who)('bookings.create', { sessionId, ...(playerIds ? { playerIds } : {}), method, requestId: `req-${Math.random().toString(36).slice(2, 12)}` })
  const ids = booked.bookings.map((b) => b.id)
  if (booked.order) await as(who)('orders.markSent', { orderId: booked.order.id, method })
  else await as(who)('bookings.markSent', { bookingId: ids[0], method })
  return ids
}

describe('Calendar To do claim copy: says they paid', () => {
  it('reads from the real payer, amount, recorded method and item title, with the they fallback and no she or he', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    await claim(w.sarah, match.sessionIds[0], undefined)
    const own = await claimCard(w.alex, 'Saturday Match Play')
    expect(own.text).toBe('Sarah Patel says they paid $30 by Venmo for Saturday Match Play. Did I get it?')
    expect(own.text).not.toMatch(/\b(she|he|her|his|sent)\b/i)
    const zelle = await w.open('Zelle Clinic', { priceCents: 4500, startTime: '19:00' })
    await claim(w.sarah, zelle.sessionIds[0], undefined, 'zelle')
    expect((await claimCard(w.alex, 'Zelle Clinic')).text).toBe('Sarah Patel says they paid $45 by Zelle for Zelle Clinic. Did I get it?')
  })

  it('names the payer and whose lesson when a guardian paid, and the combined amount for a two-kid order', async () => {
    const w = await world()
    const juniors = await w.open('Junior Clinic', { priceCents: 2500 })
    await claim(w.dave, juniors.sessionIds[0], [w.mia])
    expect((await claimCard(w.alex, 'Junior Clinic')).text).toBe('Dave Kim says they paid $25 by Venmo for Mia’s Junior Clinic. Did I get it?')
    const duo = await w.open('Duo Clinic', { priceCents: 2000, startTime: '19:00' })
    await claim(w.dave, duo.sessionIds[0], [w.mia, w.noah])
    const order = (await cards(w.alex)).find((c) => c.kind === 'claim' && c.text.includes('Duo Clinic'))!
    expect(order.text).toMatch(/^Dave Kim says they paid \$40 by Venmo for Mia and Noah’s Duo Clinic\. Did I get it\?$|^Dave Kim says they paid \$40 by Venmo for .*Duo Clinic\. Did I get it\?$/)
    expect(order.text).not.toMatch(/\bsent\b/)
  })

  it('keeps Got it and Remind as they were, and leaves the Money claim row wording alone', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    const [id] = await claim(w.sarah, match.sessionIds[0], undefined)
    const card = await claimCard(w.alex, 'Saturday Match Play')
    expect(card.actions[0]).toMatchObject({ key: 'yes', command: 'bookings.markPaid', input: { bookingId: id, method: 'venmo' } })
    const money = await as(w.alex)('money.summary', {})
    expect(JSON.stringify(money)).toContain('Says they sent $30 by Venmo')
  })
})

describe('Calendar To do portraits: only an authorized, confirmed adult and only the displayed person', () => {
  it('a self-paying adult client shows their own portrait; an adult with no avatar shows none', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    await claim(w.sarah, match.sessionIds[0], undefined)
    expect((await claimCard(w.alex, 'Saturday Match Play')).person).toEqual({ name: 'Sarah', photoUrl: PHOTO.sarah })
    await setPhoto(w.sarah.userId, '')
    await db.query(`UPDATE users SET avatar_url = NULL WHERE id = $1`, [w.sarah.userId])
    expect((await claimCard(w.alex, 'Saturday Match Play')).person).toEqual({ name: 'Sarah', photoUrl: null })
  })

  it('a guardian who paid stays initials-only and never gets a child’s portrait, even when the child has the same name', async () => {
    const w = await world()
    const twin = (await as(w.dave)('family.addJunior', { displayName: 'Dave Kim', birthDate: `${y - 9}-04-04`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1`, [twin, PHOTO.twin])
    const juniors = await w.open('Junior Clinic', { priceCents: 2500 })
    await claim(w.dave, juniors.sessionIds[0], [twin])
    const c = await claimCard(w.alex, 'Junior Clinic')
    expect(c.person).toEqual({ name: 'Dave', photoUrl: null })
    const json = JSON.stringify(await cards(w.alex))
    for (const portrait of [PHOTO.dave, PHOTO.mia, PHOTO.twin, PHOTO.kid2]) expect(json).not.toContain(portrait)
  })

  it('the possessive follows who actually paid, not equal names: a same-name guardian and child keep it, a self-paying adult never has it', async () => {
    const w = await world()
    const twin = (await as(w.dave)('family.addJunior', { displayName: 'Dave Kim', birthDate: `${y - 9}-04-04`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const juniors = await w.open('Junior Clinic', { priceCents: 2500 })
    await claim(w.dave, juniors.sessionIds[0], [twin])
    expect((await claimCard(w.alex, 'Junior Clinic')).text).toBe('Dave Kim says they paid $25 by Venmo for Dave’s Junior Clinic. Did I get it?')
    const own = await w.open('Adult Clinic', { startTime: '19:00' })
    await claim(w.dave, own.sessionIds[0], undefined)
    expect((await claimCard(w.alex, 'Adult Clinic')).text).toBe('Dave Kim says they paid $30 by Venmo for Adult Clinic. Did I get it?')
  })

  it('a booking whose payer is a different adult than the player names the actual payer, drops the portrait and keeps the possessive', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    const [id] = await claim(w.sarah, match.sessionIds[0], undefined)
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [id, w.olive.userId])
    await setPhoto(w.olive.userId, photo('9'))
    const c = await claimCard(w.alex, 'Saturday Match Play')
    expect(c.text).toBe('Olive Quinn says they paid $30 by Venmo for Sarah’s Saturday Match Play. Did I get it?')
    expect(c.person).toEqual({ name: 'Olive', photoUrl: null })
    expect(JSON.stringify(c)).not.toContain(photo('9'))
  })

  it('Money’s claim rows keep exactly their shape: the Calendar-only fields never ride on money.summary', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    await claim(w.sarah, match.sessionIds[0], undefined)
    const row = (await as(w.alex)('money.summary', {})).claims!.rows[0] as unknown as Record<string, unknown>
    for (const internal of ['sentMethod', 'payerLabel', 'payerIsPlayer']) expect(row).not.toHaveProperty(internal)
    expect(Object.keys(row).sort()).toEqual(['amountCents', 'bookingId', 'bookingIds', 'eventId', 'markPaidConfirm', 'markPaidMethod', 'markPaidMethods', 'orderId', 'payerName', 'photoUrl', 'playerId', 'playerName', 'registrationId', 'registrationIds', 'sessionId', 'student', 'text', 'title', 'whenText', 'whoText'].sort())
  })

  it('never borrows a portrait by name: a different adult called the same with a portrait is not used', async () => {
    const w = await world()
    const stranger = await makeUser('Sarah Patel')
    await setPhoto(stranger.userId, PHOTO.stranger)
    await db.query(`UPDATE users SET avatar_url = NULL WHERE id = $1`, [w.sarah.userId])
    const match = await w.open('Saturday Match Play')
    await claim(w.sarah, match.sessionIds[0], undefined)
    expect((await claimCard(w.alex, 'Saturday Match Play')).person).toEqual({ name: 'Sarah', photoUrl: null })
    expect(JSON.stringify(await cards(w.alex))).not.toContain(PHOTO.stranger)
  })

  it('shows no portrait when the payer is not an active client, or the account is deleted or unconfirmed', async () => {
    for (const [label, breakIt] of [
      ['not an active client', (w: Awaited<ReturnType<typeof world>>) => db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2`, [w.alex.providerId, w.sarah.playerId])],
      ['deleted account', (w: Awaited<ReturnType<typeof world>>) => db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.sarah.userId])],
      ['adult not confirmed', (w: Awaited<ReturnType<typeof world>>) => db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [w.sarah.userId])],
      ['not onboarded', (w: Awaited<ReturnType<typeof world>>) => db.query(`UPDATE users SET onboarded_at = NULL WHERE id = $1`, [w.sarah.userId])],
    ] as const) {
      await resetDb()
      const w = await world()
      const match = await w.open('Saturday Match Play')
      await claim(w.sarah, match.sessionIds[0], undefined)
      expect((await claimCard(w.alex, 'Saturday Match Play')).person?.photoUrl, `${label} before`).toBe(PHOTO.sarah)
      await breakIt(w)
      const after = (await cards(w.alex)).find((c) => c.kind === 'claim')
      if (after) expect(after.person?.photoUrl, label).toBeNull()
    }
  })

  it('shows no portrait either way once the coach and the payer have blocked each other', async () => {
    for (const [label, apply] of [
      ['coach blocked the payer', (w: Awaited<ReturnType<typeof world>>) => blockUser(db, w.alex.userId, w.sarah.userId)],
      ['payer blocked the coach', (w: Awaited<ReturnType<typeof world>>) => blockUser(db, w.sarah.userId, w.alex.userId)],
      ['coach blocked the payer as a provider', (w: Awaited<ReturnType<typeof world>>) => db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.alex.providerId, w.sarah.userId])],
    ] as const) {
      await resetDb()
      const w = await world()
      const match = await w.open('Saturday Match Play')
      await claim(w.sarah, match.sessionIds[0], undefined)
      await apply(w)
      const after = (await cards(w.alex)).find((c) => c.kind === 'claim')
      if (after) expect(after.person?.photoUrl, label).toBeNull()
    }
  })

  it('a waitlisted or requesting adult shows their portrait, a child shows initials even with an avatar, and a non-client shows none', async () => {
    const w = await world()
    const full = await w.open('Saturday Match Play', { capacity: 1 })
    await as(w.olive)('bookings.create', { sessionId: full.sessionIds[0], method: 'venmo' })
    await as(w.sam)('bookings.create', { sessionId: full.sessionIds[0], method: 'venmo' })
    await as(w.dave)('bookings.create', { sessionId: full.sessionIds[0], playerIds: [w.mia], method: 'venmo', requestId: 'req-wait-mia' })
    const waiting = (await cards(w.alex)).filter((c) => c.kind === 'waiting')
    expect(waiting.map((c) => [c.person?.name, c.person?.photoUrl]).sort()).toEqual([['Mia', null], ['Sam', PHOTO.sam]])
    const reqSession = await w.open('Request Clinic', { startTime: '19:30' })
    const [adultReq] = (await as(w.sam)('bookings.create', { sessionId: reqSession.sessionIds[0], method: 'venmo' })).bookings
    const [childReq] = (await as(w.dave)('bookings.create', { sessionId: reqSession.sessionIds[0], playerIds: [w.noah], method: 'venmo', requestId: 'req-req-noah' })).bookings
    await db.query(`UPDATE bookings SET status = 'requested' WHERE id = ANY($1::text[])`, [[adultReq.id, childReq.id]])
    const requests = (await cards(w.alex)).filter((c) => c.kind === 'join_request')
    expect(requests.map((c) => [c.person?.name, c.person?.photoUrl]).sort()).toEqual([['Noah', null], ['Sam', PHOTO.sam]])
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2`, [w.alex.providerId, w.sam.playerId])
    expect((await cards(w.alex)).filter((c) => c.kind === 'join_request' && c.person?.name === 'Sam').map((c) => c.person?.photoUrl)).toEqual([null])
  })

  it('the named payer on a check shows the same authorized portrait, and none when the policy fails', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    const [id] = await claim(w.sarah, match.sessionIds[0], undefined)
    await db.query(`UPDATE bookings SET sent_at = NULL, sent_method = NULL, sent_cents = NULL WHERE id = $1`, [id])
    await db.query(`INSERT INTO claim_checks (id, provider_id, booking_id, claim_cents, method, claimed_at, back_cents, fee_cents, kind, reason) VALUES ('clc_t1', $1, $2, 3000, 'venmo', now(), 0, 0, 'closed', 'Cancelled')`, [w.alex.providerId, id])
    const check = (await cards(w.alex)).find((c) => c.kind === 'claim_check')!
    expect(check.person).toEqual({ name: 'Sarah', photoUrl: PHOTO.sarah })
    await blockUser(db, w.sarah.userId, w.alex.userId)
    expect((await cards(w.alex)).find((c) => c.kind === 'claim_check')!.person).toEqual({ name: 'Sarah', photoUrl: null })
  })

  it('another coach never sees these portraits, and no raw ids or profile metadata ride on the cards', async () => {
    const w = await world()
    const match = await w.open('Saturday Match Play')
    await claim(w.sarah, match.sessionIds[0], undefined)
    const beth = await makeProvider('Beth Coach')
    expect(JSON.stringify(await cards(beth))).not.toContain(PHOTO.sarah)
    const json = JSON.stringify(await cards(w.alex))
    for (const secret of [w.sarah.userId, w.dave.userId, w.sarah.playerId, w.mia, w.noah, 'gender', 'pronoun', 'birth']) expect(json).not.toContain(secret as string)
  })
})

describe('open camp claims keep their option-label order whatever their portraits are', () => {
  it('lists camp claims by option label in Money and in the Calendar To do, even when the portrait order is the opposite and one has none', async () => {
    const w = await world()
    const start = daysFromToday(10)
    const created = await as(w.alex)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['venmo'], capacity: 10,
      schedule: { startDate: start, endDate: daysFromToday(13), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Charlie pass', priceCents: 30000 }, { label: 'Alpha pass', priceCents: 10000 }, { label: 'Bravo pass', priceCents: 20000 }, { label: 'Delta pass', priceCents: 15000 }],
    } as never)
    await as(w.alex)('events.publish', { eventId: created.event.id })
    const options = new Map((await as(w.alex)('events.get', { eventId: created.event.id })).options.map((o) => [o.label, o.id]))
    const [ann, bea, cy, dee] = await Promise.all([makeUser('Ann Lee'), makeUser('Bea Lee'), makeUser('Cy Lee'), makeUser('Dee Lee')])
    const plan: [Actor, string, string | null][] = [[ann, 'Alpha pass', photo('f')], [bea, 'Bravo pass', photo('e')], [cy, 'Charlie pass', photo('d')], [dee, 'Delta pass', null]]
    for (const [who, label, portrait] of [...plan].reverse()) {
      if (portrait) await setPhoto(who.userId, portrait)
      const signed = await as(who)('events.register', { eventId: created.event.id, optionId: options.get(label)!, playerId: who.playerId!, photoConsent: true, method: 'venmo' } as never)
      await as(who)('events.markSent', { registrationId: signed.registration.id, method: 'venmo' })
    }
    const expected = ['Alpha pass', 'Bravo pass', 'Charlie pass', 'Delta pass']
    const money = (await as(w.alex)('money.summary', {})).claims!.rows.filter((r) => r.title.startsWith('Winter Camp'))
    expect(money.map((r) => r.title.split(' · ')[1])).toEqual(expected)
    const todo = (await cards(w.alex)).filter((c) => c.kind === 'claim' && c.text.includes('Winter Camp'))
    expect(todo.map((c) => c.person?.name)).toEqual(['Ann', 'Bea', 'Cy', 'Dee'])
    expect(todo.map((c) => c.person?.photoUrl)).toEqual([photo('f'), photo('e'), photo('d'), null])
    expect(money.map((r) => r.amountCents)).toEqual([10000, 20000, 30000, 15000])
  })
})

describe('the portrait policy is the Money ledger’s', () => {
  it('shares the exact adult, deleted and block predicate with Money', () => {
    const ledger = readFileSync('src/server/modules/payments/ledger.ts', 'utf8')
    const body = ledger.slice(ledger.indexOf('const PHOTO_USER_OK'), ledger.indexOf('async function withPhotos'))
    const template = body.slice(body.indexOf('`') + 1, body.lastIndexOf('`'))
    expect(PHOTO_USER_OK('${viewer}')).toBe(template)
  })
})
