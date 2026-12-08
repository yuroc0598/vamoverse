import { assertSelfPlayEnv } from './fixture-guard'
import { closeDb, db, tx } from '../src/server/db'
import { runAs } from '../src/server/commands/run'
import { loadActor } from '../src/server/modules/users/accounts'
import { addDays, daysFromToday, weekdayOf } from '../src/lib/time'

interface Card {
  key: string
  title: string
  kind: 'private' | 'semi_private' | 'group'
  audience: 'all' | 'adults' | 'juniors'
  capacity: number
  priceCents: number
  weekdays: number[] | null
  time: string
  minutes: number
  level?: { system: 'utr'; min: number; max: number }
  stock: boolean
}

export const LESSONS_48_110_CARDS: Card[] = [
  { key: 'private', title: 'Private lesson', kind: 'private', audience: 'all', capacity: 1, priceCents: 9000, weekdays: [4, 6], time: '16:00', minutes: 60, stock: true },
  { key: 'group2', title: 'Small group lesson', kind: 'semi_private', audience: 'adults', capacity: 2, priceCents: 5500, weekdays: null, time: '09:00', minutes: 60, stock: true },
  { key: 'juniorDev', title: 'Junior Development (10–14)', kind: 'group', audience: 'juniors', capacity: 8, priceCents: 3500, weekdays: [2, 4], time: '16:00', minutes: 90, stock: true },
  { key: 'doubles', title: '3.5 Doubles Clinic', kind: 'group', audience: 'adults', capacity: 8, priceCents: 4000, weekdays: [3], time: '18:00', minutes: 90, stock: true },
  { key: 'aces', title: 'Little Aces (6–9)', kind: 'group', audience: 'juniors', capacity: 6, priceCents: 3000, weekdays: [0], time: '09:00', minutes: 60, stock: false },
  { key: 'advanced', title: 'Adult Advanced Group (UTR 6–8)', kind: 'group', audience: 'adults', capacity: 8, priceCents: 4500, weekdays: [1], time: '19:00', minutes: 90, level: { system: 'utr', min: 6, max: 8 }, stock: false },
  { key: 'matchPlay', title: 'Saturday Match Play', kind: 'group', audience: 'adults', capacity: 8, priceCents: 4000, weekdays: [6], time: '11:00', minutes: 90, stock: true },
  { key: 'cardio', title: 'Cardio Tennis', kind: 'group', audience: 'adults', capacity: 10, priceCents: 2500, weekdays: [5], time: '18:00', minutes: 60, stock: true },
]

const METHODS: ('venmo' | 'cash')[] = ['venmo', 'cash']
const ANCHORED = LESSONS_48_110_CARDS.slice(1)

interface Row {
  id: string
  title: string
  kind: string
  audience: string
  capacity: number
  priceCents: number
  weekdays: number[] | null
  time: string
  minutes: number
  startDate: string
  visibility: string
  levelSystem: string | null
  levelMin: number | null
  levelMax: number | null
  status: string
  live: boolean
}

const SELECT = `SELECT o.id, o.title, o.kind, o.audience, o.capacity, o.price_cents AS "priceCents", o.repeat_weekdays AS weekdays, to_char(o.start_time, 'HH24:MI') AS time,
  o.duration_minutes AS minutes, o.start_date::text AS "startDate", o.visibility, o.level_system AS "levelSystem", o.level_min AS "levelMin", o.level_max AS "levelMax", o.status,
  EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.ends_at > now()) AS live
  FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active'`

const sameDays = (a: number[] | null, b: number[] | null) => JSON.stringify(a) === JSON.stringify(b)

function firstDayOn(weekdays: number[] | null, from: string): string {
  if (!weekdays) return from
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i)
    if (weekdays.includes(weekdayOf(day))) return day
  }
  throw new Error('Lessons 48/110 fixture: no matching weekday.')
}

function latestBefore(weekdays: number[], time: string, limit: string): string {
  const [limitDate, limitTime] = limit.split(' ')
  for (let i = 0; i < 14; i++) {
    const day = addDays(limitDate, -i)
    if (weekdays.includes(weekdayOf(day)) && `${day} ${time}` < `${limitDate} ${limitTime}`) return day
  }
  throw new Error('Lessons 48/110 fixture: no anchor before the limit.')
}

export async function seedLessons48110(options: { acceptCancelledBookings?: boolean } = {}) {
  assertSelfPlayEnv(process.env)
  const [user] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app'`)
  const alex = user ? await loadActor(db, user.id) : null
  if (!alex?.providerId) throw new Error('Lessons 48/110 fixture needs the stock demo coach.')
  const run = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at, id LIMIT 1`, [alex.providerId])
  const [provider] = await db.query<{ hours: number; zone: string }>(`SELECT cancel_window_hours AS hours, timezone AS zone FROM providers WHERE id = $1`, [alex.providerId])
  if (!court || provider?.hours !== 24) throw new Error('Lessons 48/110 fixture needs the stock coach court and 24-hour cancellation policy.')
  const zone = provider.zone
  const rows = () => db.query<Row>(SELECT, [alex.providerId])
  const pick = (all: Row[], card: Card) => {
    const found = all.filter((r) => r.title === card.title && r.kind === card.kind && r.visibility === 'public' && (card.key === 'private' ? r.audience === 'all' : true))
    if (found.length > 1) throw new Error(`Lessons 48/110 fixture is ambiguous: more than one ${card.title}.`)
    return found[0]
  }

  const before = await rows()
  const private_ = pick(before, LESSONS_48_110_CARDS[0])
  if (!private_ || private_.capacity !== 1 || private_.priceCents !== 9000 || private_.minutes !== 60) throw new Error('Lessons 48/110 fixture needs the stock generic Private lesson.')
  for (const card of LESSONS_48_110_CARDS) {
    const found = pick(before, card)
    if (card.stock && !found) throw new Error(`Lessons 48/110 fixture needs the stock ${card.title}.`)
  }

  const changed: string[] = []
  const staging = daysFromToday(2, zone)
  const planFor = (current: Row, card: Card) => {
    const schedule = !sameDays(current.weekdays, card.weekdays) || current.time !== card.time || current.minutes !== card.minutes
    const details = current.capacity !== card.capacity || current.priceCents !== card.priceCents
    if (!schedule && !details) return null
    return {
      schedule,
      input: {
        offeringId: current.id, allowOverlap: true, skipEventDays: true, holidays: 'keep' as const,
        ...(current.capacity !== card.capacity ? { capacity: card.capacity } : {}),
        ...(current.priceCents !== card.priceCents ? { priceCents: card.priceCents } : {}),
        ...(schedule ? { startTime: card.time, durationMinutes: card.minutes, ...(card.weekdays ? { repeatWeekdays: card.weekdays } : {}) } : {}),
      },
    }
  }
  const cancelling: string[] = []
  for (const card of ANCHORED) {
    const current = pick(before, card)
    const plan = current ? planFor(current, card) : null
    if (!current || !plan?.schedule) continue
    const preview = await run('offerings.movePreview', plan.input)
    if (/cancelled/.test(preview.text)) cancelling.push(`${card.title}: ${preview.text}`)
  }
  if (cancelling.length && !options.acceptCancelledBookings) {
    throw new Error(`Lessons 48/110 fixture stopped, nothing written: the product cancels booked lessons that cannot move (${cancelling.join(' | ')}). Pass the explicit acceptance to continue.`)
  }
  for (const card of ANCHORED) {
    const current = pick(await rows(), card)
    if (!current) {
      const created = await run('offerings.create', {
        holidays: 'keep', skipEventDays: true, kind: card.kind, title: card.title, capacity: card.capacity, priceCents: card.priceCents, methods: METHODS, courtId: court.id, audience: card.audience,
        ...(card.level ? { levelSystem: card.level.system, levelMin: card.level.min, levelMax: card.level.max } : {}),
        startDate: firstDayOn(card.weekdays, staging), startTime: card.time, durationMinutes: card.minutes,
        ...(card.weekdays ? { repeatWeekdays: card.weekdays } : {}),
      })
      if (!created?.offering?.id) throw new Error(`Lessons 48/110 fixture could not create ${card.title}.`)
      changed.push(`created ${card.title}`)
      continue
    }
    const plan = planFor(current, card)
    if (!plan) continue
    await run(plan.schedule ? 'offerings.move' : 'offerings.update', plan.input)
    changed.push(`${plan.schedule ? 'moved' : 'updated'} ${card.title}`)
  }

  const after = await rows()
  const mine = new Set(ANCHORED.map((c) => pick(after, c)?.id))
  const others = after.filter((r) => r.id !== private_.id && !mine.has(r.id) && r.live)
  const ceiling = others.map((r) => `${r.startDate} ${r.time}`).sort()[0]
  if (!ceiling) throw new Error('Lessons 48/110 fixture found no other stock card to order against.')
  let limit = ceiling
  const anchors = new Map<string, string>()
  for (const card of [...ANCHORED].reverse()) {
    const row = pick(after, card)!
    const weekdays = card.weekdays ?? [weekdayOf(row.startDate)]
    const day = latestBefore(weekdays, card.time, limit)
    anchors.set(row.id, day)
    limit = `${day} ${card.time}`
  }
  const pins = ANCHORED.map((c) => pick(after, c)!).filter((r) => r.startDate !== anchors.get(r.id))
  if (pins.length) {
    await tx(async (t) => {
      for (const r of pins) await t.query(`UPDATE offerings SET start_date = $2, updated_at = now() WHERE id = $1 AND provider_id = $3`, [r.id, anchors.get(r.id), alex.providerId])
    })
    changed.push(`anchored ${pins.length}`)
  }

  const final = await rows()
  const { current } = await run('offerings.all', { kind: 'lessons' })
  const expected = LESSONS_48_110_CARDS.map((c) => c.title)
  const head = current.slice(0, expected.length)
  if (JSON.stringify(head.map((c) => c.title)) !== JSON.stringify(expected)) {
    throw new Error(`Lessons 48/110 readback order is ${head.map((c) => c.title).join(' | ')}; reset the admitted disposable fixture.`)
  }
  const cards = LESSONS_48_110_CARDS.map((card, i) => {
    const item = head[i]
    const row = pick(final, card)
    if (item.type !== 'offering' || !row || row.id !== item.id) throw new Error(`Lessons 48/110 readback card ${i + 1} is not the ${card.title} offering.`)
    const wrong = row.capacity !== card.capacity || row.priceCents !== card.priceCents || !sameDays(row.weekdays, card.weekdays) || row.time !== card.time || row.minutes !== card.minutes ||
      row.audience !== card.audience || (card.level ? row.levelSystem !== card.level.system || row.levelMin !== card.level.min || row.levelMax !== card.level.max : false)
    if (wrong) throw new Error(`Lessons 48/110 readback ${card.title} does not match the contract; reset the admitted disposable fixture.`)
    if (item.cancelLine !== 'Free to cancel until 24 hours before') throw new Error(`Lessons 48/110 readback ${card.title} changed the cancellation policy.`)
    return { title: item.title, id: item.id }
  })
  const dayAhead = await db.query<{ id: string; n: number }>(
    `SELECT o.id, count(s.id)::int AS n FROM offerings o LEFT JOIN sessions s ON s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day'
     WHERE o.id = ANY($1) GROUP BY o.id`, [cards.map((c) => c.id)])
  const missing = cards.filter((c) => !(dayAhead.find((d) => d.id === c.id)?.n))
  if (missing.length) throw new Error(`Lessons 48/110 readback: no scheduled occurrence beyond tomorrow for ${missing.map((m) => m.title).join(', ')}.`)
  return { changed, order: cards.map((c) => c.title), facts: head.map((c) => (c.type === 'offering' ? c.factLines.join(' | ') : '')) }
}

if (require.main === module) {
  seedLessons48110({ acceptCancelledBookings: process.env.LESSONS_48_110_ACCEPT_CANCELLED_BOOKINGS === 'yes' })
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(error instanceof Error ? error.message : 'Lessons 48/110 fixture failed.'); process.exitCode = 1 })
    .finally(closeDb)
}
