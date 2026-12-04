import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { formatDateTime } from '@/lib/time'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

const sessionOf = (title: string, n = 0) => db.query<{ id: string; startsAt: Date }>(
  `SELECT s.id, s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = $1 ORDER BY s.starts_at OFFSET $2 LIMIT 1`, [title, n]).then((r) => r[0])

const bookingsIn = (sessionId: string) => db.query<{ player: string; status: string; bookedBy: string; orderId: string | null; sent: string | null }>(
  `SELECT player_name AS player, status, booked_by_user_id AS "bookedBy", order_id AS "orderId", sent_method AS sent FROM bookings WHERE session_id = $1 ORDER BY created_at, player_name`, [sessionId])

let alex: Actor, dave: Actor, ken: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, dave, ken] = await Promise.all(['+14155550101', '+14155550105', '+14155550107'].map(byPhone))
}, 120_000)

describe('the seed gives the test accounts ready-made scenarios', () => {
  it('Alex has a bio, a past student with nothing coming up, and an ended clinic and camp under Lessons', async () => {
    expect((await db.query<{ bio: string }>(`SELECT bio FROM providers WHERE user_id = $1`, [alex.userId]))[0].bio).toMatch(/twelve years/)
    const olivia = (await as(alex)('clients.list', { booked: true, includeArchived: true })).find((c) => c.playerName === 'Olivia Martinez')!
    expect(olivia).toMatchObject({ upcoming: 0, lastSessionAt: expect.any(Date) })
    expect((await as(alex)('people.get', { playerId: olivia.playerId })).history.rows).toHaveLength(1)
    const { current, past } = await as(alex)('offerings.all', { kind: 'lessons' })
    expect(past.map((o) => o.title)).toEqual(expect.arrayContaining(['Summer Camp 2026', 'Fall Junior Clinic', 'Olivia’s private lesson']))
    expect(current.map((o) => o.title)).not.toContain('Fall Junior Clinic')
    expect(past.find((o) => o.title === 'Summer Camp 2026')).toMatchObject({ type: 'event', statusLabel: 'Finished', summary: expect.stringContaining('Jul 13') })
    const [line] = await db.query<{ body: string }>(
      `SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = c.direct_user_id WHERE u.display_name = 'Olivia Martinez' AND m.kind = 'system'`)
    const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.now() - 12 * 86_400_000)).replace(',', '')
    expect(line.body).toBe(`Olivia booked a private lesson with Alex · ${day}, 10 AM`)
  })

  it('runs once', async () => {
    expect(await seed()).toBe(false)
  })

  it('Dave: Noah’s private lesson is well inside the 24-hour cancel window, clear of Alex’s other lessons, and paid, so a late cancel is testable', async () => {
    const lesson = await db.query<{ startsAt: Date; status: string; paymentStatus: string }>(
      `SELECT s.starts_at AS "startsAt", b.status, b.payment_status AS "paymentStatus" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_name = 'Noah Kim' AND b.status = 'confirmed'`)
    expect(lesson).toHaveLength(1)
    const hours = (new Date(lesson[0].startsAt).getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(15.9)
    expect(hours).toBeLessThan(22.6)
    expect(lesson[0].paymentStatus).toBe('paid')
    expect(await db.query(
      `SELECT o.id FROM bookings b JOIN sessions n ON n.id = b.session_id JOIN sessions o ON o.provider_id = n.provider_id AND o.id <> n.id AND o.status = 'scheduled' AND o.starts_at < n.ends_at AND o.ends_at > n.starts_at
       WHERE b.player_name = 'Noah Kim' AND b.status = 'confirmed'`)).toEqual([])
  })

  it('Dave: Leo’s group lesson was moved and waits for an answer; Mia owes a Venmo lesson due in 2 days', async () => {
    const todo = await as(dave)('todo.list', {})
    expect(todo.cards.filter((c) => c.kind === 'move_ok')).toEqual([expect.objectContaining({ text: expect.stringMatching(/^Alex moved Leo’s Junior Development \(10–14\) to 4:30 PM\. Can I make it\?$/) })])
    expect(await db.query(`SELECT 1 FROM bookings WHERE player_name = 'Leo Kim' AND moved_from IS NOT NULL AND moved_at IS NOT NULL`)).toHaveLength(1)
    const mia = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.playerName === 'Mia Kim' && i.bookingId !== null)!
    const due = await db.query<{ dueDay: string; inTwo: string }>(
      `SELECT to_char((s.starts_at - interval '24 hours') AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS "dueDay", to_char((now() + interval '2 days') AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS "inTwo"
       FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [mia.bookingId])
    expect(due[0].dueDay).toBe(due[0].inTwo)
    expect(mia.dueText).toMatch(/^Pay by /)
  })

  it('a small group lesson with two families, and a sibling pair in another', async () => {
    const two = await bookingsIn((await sessionOf('Small group lesson')).id)
    expect(two.map((b) => b.player)).toEqual(['Maya Chen', 'Sarah Patel'])
    expect(new Set(two.map((b) => b.bookedBy)).size).toBe(2)
    const pair = await bookingsIn((await sessionOf('Junior small group')).id)
    expect(pair.map((b) => [b.player, b.status, b.bookedBy])).toEqual([['Kai Ito', 'confirmed', ken.userId], ['Ren Ito', 'confirmed', ken.userId]])
  })

  it('a weekly group with one spot left, and a full one with a waitlist', async () => {
    const cardio = await db.query<{ capacity: number; weekly: boolean }>(`SELECT capacity, repeat_weekdays IS NOT NULL AS weekly FROM offerings WHERE title = 'Cardio Tennis'`)
    expect(cardio).toEqual([{ capacity: 3, weekly: true }])
    expect((await bookingsIn((await sessionOf('Cardio Tennis')).id)).map((b) => b.status)).toEqual(['confirmed', 'confirmed'])
    expect(await db.query(`SELECT 1 FROM offerings WHERE title = 'Saturday Match Play' AND repeat_weekdays IS NOT NULL`)).toHaveLength(1)
    expect((await bookingsIn((await sessionOf('Saturday Match Play')).id)).map((b) => [b.player, b.status]))
      .toEqual([['Maya Chen', 'confirmed'], ['Sarah Patel', 'confirmed'], ['Sam Okafor', 'waitlisted']])
  })

  it('a camp with a held card sign-up, and a junior camp one of Dave’s kids is too young for', async () => {
    const held = await db.query<{ until: Date }>(`SELECT r.hold_expires_at AS until FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE p.display_name = 'Ren Ito' AND r.status = 'held'`)
    expect(held).toHaveLength(1)
    expect(new Date(held[0].until).getTime() - Date.now()).toBeGreaterThan(3 * 3_600_000)
    const [winter] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Winter Camp' AND status = 'published'`)
    const view = await as(dave)('events.view', { eventId: winter.id })
    const states = Object.fromEntries(view.family.map((p) => [p.displayName, p.state]))
    expect(states).toEqual({ 'Mia Kim': 'not_eligible', 'Noah Kim': 'pick', 'Leo Kim': 'pick' })
  })

  it('Alex: one join request, one Venmo to confirm, one finished lesson without attendance', async () => {
    const kinds = (await as(alex)('todo.list', {})).cards.map((c) => c.kind)
    expect(kinds.filter((k) => k === 'join_request')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'claim')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'attendance')).toHaveLength(1)
  })

  it('no two kids share a name', async () => {
    expect(await db.query(`SELECT display_name FROM players WHERE guardian_user_id IS NOT NULL GROUP BY display_name HAVING count(*) > 1`)).toEqual([])
  })

  it('To pay: a held spot comes first with its hold time; every line says when it’s due; cash says bring it', async () => {
    const ken2 = (await as(ken)('payments.toPay', {}))!
    expect(ken2.items[0]).toMatchObject({ playerName: 'Ren Ito', title: 'Junior Camp · Whole week', howText: 'Pay by card', dueText: expect.stringMatching(/^Held until \d{1,2}:\d\d [AP]M$/) })
    expect(ken2.items[0].amountCents).toBeGreaterThan(37_500)
    const dave2 = (await as(dave)('payments.toPay', {}))!
    const line = (name: string, title: string) => dave2.items.find((i) => i.playerName === name && i.title.startsWith(title))!
    expect(line('Leo Kim', 'Junior Development').dueText).toMatch(/^Was due [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(line('Mia Kim', 'Private lesson').dueText).toMatch(/^Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(line('Mia Kim', 'Junior Camp').dueText).toMatch(/^Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(line('Leo Kim', 'Fremont Open').dueText).toMatch(/^Bring \$45 cash on Sat, [A-Z][a-z]{2} \d{1,2}$/)
    const maya = await byPhone('+14155550103')
    expect((await as(maya)('payments.toPay', {}))!.items.find((i) => i.title === 'Small group lesson')!.dueText).toMatch(/^Bring \$60 cash to the lesson \([A-Z][a-z]{2} 9 AM\)$/)
    for (const who of [dave, ken, maya]) for (const i of (await as(who)('payments.toPay', {}))!.items) expect(i.dueText).toBeTruthy()
  })

  it('a sibling lesson shows the whole order', async () => {
    const [kai] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Kai Ito' AND order_id IS NOT NULL`)
    const page = await as(ken)('bookings.get', { bookingId: kai.id })
    expect(page.priceText).toBe('Kai and Ren · $120 ($60 each) · Venmo')
  })

  it('Sam’s waitlist spot says the position and what happens next', async () => {
    const sam = await byPhone('+14155550102')
    const [w] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Sam Okafor' AND status = 'waitlisted'`)
    const page = await as(sam)('bookings.get', { bookingId: w.id })
    expect(page.headline.body).toMatch(/^#1 on the waitlist\. If a spot opens, we’ll book you and text you; then pay Alex \$30 in cash\. The waitlist closes when it starts \(.+\)\.$/)
    expect(page.cancelTerms).toMatchObject({ rule: 'Withdrawing is free.', summary: 'Withdrawing is free.' })
  })

  it('a late cancel says how much comes back before you confirm', async () => {
    const [noah] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Noah Kim' AND status = 'confirmed'`)
    const terms = (await as(dave)('bookings.get', { bookingId: noah.id })).cancelTerms!
    expect(terms.rule).toMatch(/^It’s less than 24 hours away\. Alex (charges \$\d+ for that|doesn’t charge for that)\. You get \$\d+ back of \$\d+(\.\d\d)?; the \$\d+(\.\d\d)? card fee is kept\.$|^It’s less than 24 hours away\. Alex charges \$90 for that\. Nothing comes back of the \$\d+(\.\d\d)? you paid\.$/)
  })

  it('after I’ve sent it, the lesson stops asking to pay and says Alex is checking', async () => {
    const [mia] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.player_name = 'Mia Kim' AND o.title = 'Private lesson'`)
    await as(dave)('bookings.markSent', { bookingId: mia.id, method: 'venmo' })
    const page = await as(dave)('bookings.get', { bookingId: mia.id })
    expect(page.headline).toMatchObject({ title: 'Waiting for Alex to confirm', body: 'You told Alex you paid $90 by Venmo.' })
    expect(page.howToPay?.payNow ?? false).toBe(false)
  })

  it('the Fremont Open has a street address; the hitting slots are Paid hitting', async () => {
    const [open] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Fremont Open'`)
    const view = await as(dave)('events.view', { eventId: open.id })
    expect(view.event.locationAddress).toMatch(/\d+ .+, Fremont, CA \d{5}/)
    expect(await db.query(`SELECT 1 FROM offerings WHERE title ILIKE '%hitting session%'`)).toEqual([])
  })

  it('Maya’s small group lesson says it’s shared without naming the other family', async () => {
    const maya = await byPhone('+14155550103')
    const [b] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE o.title = 'Small group lesson' AND b.player_name = 'Maya Chen'`)
    const page = await as(maya)('bookings.get', { bookingId: b.id })
    expect(page.shareText).toBe('Shared with 1 other family')
    expect(page.priceText).toBe('$60 · Cash')
    expect(JSON.stringify(page)).not.toContain('Sarah')
  })

  it('a card that didn’t go through on a lesson that also takes Venmo shows the plain amount and both ways, on both sides', async () => {
    const maya = await byPhone('+14155550103')
    const line = (await as(maya)('payments.toPay', {}))!.items.find((i) => i.title === 'Private lesson' && i.cardFailed)!
    expect(line.amountCents).toBe(9000)
    expect(line.howText).toMatch(/^\$90 by Venmo, or \$93(\.\d\d)? by card$/)
    expect(line.dueText).toMatch(/^Was due [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    const card = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.path.includes(line.bookingId!))!
    expect(card.text).toMatch(/^I need to pay \$90 for private lesson\.$/)
    expect(card.text).not.toContain('Maya')
    const page = await as(maya)('bookings.get', { bookingId: line.bookingId! })
    expect(page.headline.title).toBe('Card didn’t go through · $90 to pay')
    expect(page.headline.body).toMatch(/^Pay \$90 by Venmo, or \$93(\.\d\d)? by card\. Was due /)
    const [{ id: sessionId, startsAt }] = await db.query<{ id: string; startsAt: Date }>(`SELECT b.session_id AS id, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [line.bookingId])
    const lessonDay = formatDateTime(startsAt, 'America/Los_Angeles', { hour: undefined, minute: undefined })
    expect(line.dueText).toBe(`Was due ${lessonDay}`)
    expect(page.headline.body).toContain(`Was due ${lessonDay}.`)
    const row = (await as(alex)('sessions.roster', { sessionId })).find((r) => r.bookingId === line.bookingId)!
    expect(row.paymentText).toBe('$90 not paid · Card didn’t go through')
  })

  it('a cash tournament page says to bring the cash on the first day', async () => {
    const sam = await byPhone('+14155550102')
    const [r] = await db.query<{ id: string }>(`SELECT r.id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE e.title = 'Fremont Open' AND r.player_name = 'Sam Okafor'`)
    const page = await as(sam)('events.registration', { registrationId: r.id })
    expect(page.headline.body).toMatch(/^Bring \$30 cash on [A-Z][a-z]{2} \d{1,2}$/)
  })

  it('a move preview names the parent who is told, with the kids, and the change', async () => {
    const [sibs] = await db.query<{ id: string }>(`SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'Junior small group'`)
    const preview = await as(alex)('sessions.movePreview', { sessionId: sibs.id, startTime: '11:30' })
    expect(preview.text).toMatch(/^[A-Z][a-z]{2} 10:30 AM → 11:30 AM\. Ken Ito \(Kai and Ren\) will be told\./)
  })

  it('To do pay cards say how and by when; a cash lesson still to come is in To pay but not in To do', async () => {
    const sam = await byPhone('+14155550102')
    expect((await as(sam)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.text.includes('Fremont Open'))).toBeUndefined()
    const cash = (await as(sam)('payments.toPay', {}))!.items.find((i) => i.title.includes('Fremont Open'))!
    expect(cash).toMatchObject({ method: 'cash', atCourt: true })
    expect(cash.dueText).toMatch(/^Bring \$30 cash/)
    const zelleItem = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.method === 'zelle' && !i.waiting && !i.atCourt)!
    const zelle = (await as(dave)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.path === zelleItem.link)!
    expect(zelle.detail).toBeNull()
    expect(JSON.stringify(zelle)).not.toMatch(/Zelle|Venmo/)
    expect(zelle.text).toMatch(/^I need to pay \$\d+(\.\d\d)? for .+\.$/)
    expect(zelle.text).not.toMatch(/ · (by|Was due) /)
    expect(zelle.actions.map((a) => a.label)).toEqual([expect.stringMatching(/^Pay \$\d+(\.\d\d)?$/)])
  })

  it('Sam’s request says what happens next; approving tells Sam the amount and the date', async () => {
    const sam = await byPhone('+14155550102')
    const [r] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Sam Okafor' AND status = 'requested'`)
    const page = await as(sam)('bookings.get', { bookingId: r.id })
    expect(page.headline.body).toMatch(/^Alex will answer soon\. If Alex says yes, pay \$40 by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\.$/)
    expect(page.cancelTerms?.rule).toBe('Withdrawing is free.')
    expect((await as(alex)('bookings.approve', { bookingId: r.id })).message).toBe('Sam is in. Sam Okafor was told.')
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.approved'`, [sam.userId])
    expect(note.body).toMatch(/Alex let you in\. Pay \$40 by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\.$/)
  })

  it('Money rows say which player they are and whether they are a student', async () => {
    const money = await as(alex)('money.summary', {})
    const leo = money.owed.find((o) => o.playerName === 'Leo Kim')!
    const [leoPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE display_name = 'Leo Kim'`)
    expect(leo).toMatchObject({ playerId: leoPlayer.id, student: true })
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [leoPlayer.id])
    expect((await as(alex)('money.summary', {})).owed.find((o) => o.playerName === 'Leo Kim')).toMatchObject({ playerId: leoPlayer.id, student: false })
    await db.query(`UPDATE clients SET status = 'active' WHERE player_id = $1`, [leoPlayer.id])
    expect(money.rows.every((r) => 'student' in r)).toBe(true)
  })

  it('the coach’s camp list says how long a held spot is kept; pay cards carry their due line', async () => {
    const [camp] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Junior Camp'`)
    const ren = (await as(alex)('events.registrations', { eventId: camp.id })).find((r) => r.playerName === 'Ren Ito')!
    expect(ren.statusLabel).toMatch(/^Held until \d{1,2}:\d\d [AP]M$/)
    const cards = (await as(dave)('todo.list', {})).cards.filter((c) => c.kind === 'pay')
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((c) => /^I need to pay \$[\d,]+(\.\d\d)? .+\.$/.test(c.text) && !/ · (by|Was due) /.test(c.text))).toBe(true)
  })

  it('To do names every kid on a shared bill, says when a card didn’t go through, and an ended hold stops reading as Paying', async () => {
    const kenCard = (await as(ken)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.text.includes('Junior small group'))!
    expect(kenCard.text).toMatch(/^I need to pay \$120 for Junior small group \(Kai and Ren\)\.$/)
    const maya = await byPhone('+14155550103')
    const failed = (await as(maya)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.text.includes('private lesson'))!
    expect(failed.detail).toBe('Card didn’t go through')
    await db.query(`UPDATE event_registrations SET hold_expires_at = now() - interval '1 minute' WHERE status = 'held'`)
    const [camp] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Junior Camp'`)
    const ren = (await as(alex)('events.registrations', { eventId: camp.id })).find((r) => r.playerName === 'Ren Ito')
    expect(ren?.statusLabel ?? 'gone').not.toMatch(/Paying|Held/)
  })

  it('a kid too young for an adults-only lesson is greyed for age first, even without a level; a shared booking page names both kids', async () => {
    const [slot] = await db.query<{ id: string }>(`SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'Private lesson' AND o.audience = 'adults' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`)
    const noah = (await as(dave)('sessions.view', { sessionId: slot.id })).family.find((p) => p.displayName === 'Noah Kim')!
    expect(noah.eligibility).toMatchObject({ eligible: false, reason: 'not_eligible', message: 'This session is for adults.' })
    const [kai] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Kai Ito' AND order_id IS NOT NULL`)
    expect((await as(ken)('bookings.get', { bookingId: kai.id })).playerName).toBe('Kai and Ren')
  })

  it('a tournament list says the age on Dec 31; Cancel day counts families', async () => {
    const [open] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Fremont Open'`)
    const ravi = (await as(alex)('events.registrations', { eventId: open.id })).find((r) => r.playerName === 'Ravi Patel')!
    expect(ravi.ageText).toMatch(/^\d{2} on Dec 31$/)
    const [camp] = await db.query<{ date: string }>(`SELECT to_char(d.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date FROM event_days d JOIN events e ON e.id = d.event_id WHERE e.title = 'Junior Camp' ORDER BY d.starts_at LIMIT 1`)
    const preview = await as(alex)('day.cancelPreview', { date: camp.date })
    expect(preview.text).toMatch(/^\d+ famil(y|ies) will be told\./)
    const [{ n }] = await db.query<{ n: number }>(`SELECT count(DISTINCT r.booked_by_user_id)::int AS n FROM event_registrations r JOIN events e ON e.id = r.event_id
      WHERE e.title = 'Junior Camp' AND (r.status = 'confirmed' OR (r.status = 'held' AND r.hold_expires_at > now()))`)
    expect(preview.told).toBe(n)
  })

  it('the student page offers Mark paid only by the ways each lesson takes', async () => {
    const [leo] = await db.query<{ id: string }>(`SELECT id FROM players WHERE display_name = 'Leo Kim'`)
    const page = await as(alex)('clients.get', { playerId: leo.id })
    const owed = page.notPaid!.rows.find((r) => r.bookingId)!
    expect(owed).toMatchObject({ markPaidMethods: ['venmo', 'zelle', 'cash'], markPaidMethod: 'venmo' })
    const fremont = page.notPaid!.rows.find((r) => r.title === 'Fremont Open')!
    expect(fremont).toMatchObject({ markPaidMethods: ['cash'], markPaidMethod: 'cash' })
    for (const r of page.comingUp?.rows ?? []) if (!r.markPaidConfirm) expect(r.markPaidMethods).toEqual([])
  })
})

describe('the seed binds its clinic chat mention with an explicit span', () => {
  it('shows Alex Sarah Patel in the clinic chat and nothing for any other seeded text', async () => {
    const [row] = await db.query<{ id: string; threadId: string }>(`SELECT m.id, m.conversation_id AS "threadId" FROM messages m WHERE m.body LIKE 'Sarah, are you coming%'`)
    const seen = (await as(alex)('messages.read', { threadId: row.threadId })).messages
    expect(seen.find((m) => m.id === row.id)).toMatchObject({ mentionSpans: [{ start: 33, end: 40, label: 'Sarah Patel' }] })
    expect(seen.filter((m) => m.id !== row.id).every((m) => !('mentionSpans' in m))).toBe(true)
    expect(await db.query(`SELECT 1 FROM chat_message_mention_spans`)).toHaveLength(1)
  })
})
