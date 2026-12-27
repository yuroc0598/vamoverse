import { readFileSync } from 'fs'
import path from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function setup() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const stranger = await makeUser('Sam Stranger')
  const startDate = daysFromToday(10)
  const create = (over: Record<string, unknown>) => as(coach)('events.create', {
    title: 'Winter Camp', description: 'Three days of drills.', bring: 'Racket, water, sunscreen.', audience: 'juniors', methods: ['venmo'], capacity: 10,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    pricing: { mode: 'full', priceCents: 24000 }, ...over,
  } as never)
  return { coach, stranger, create }
}

describe('What to bring has exactly the access the public description has', () => {
  it('a draft is hidden from everyone but its hosts, for both fields together', async () => {
    const { coach, stranger, create } = await setup()
    const draft = await create({})
    await expect(as(stranger)('events.view', { eventId: draft.event.id })).rejects.toMatchObject({ message: 'Event not found.' })
    const host = await as(coach)('events.view', { eventId: draft.event.id })
    expect(host.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket, water, sunscreen.' })
  })

  it('an unlisted published camp opens by link with both fields and stays out of Find; a listed one shows in Find', async () => {
    const { coach, stranger, create } = await setup()
    const unlisted = await create({ listed: false })
    await as(coach)('events.publish', { eventId: unlisted.event.id })
    const seen = await as(stranger)('events.view', { eventId: unlisted.event.id })
    expect(seen.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket, water, sunscreen.' })
    expect(await as(stranger)('find.events', {})).toEqual([])
    const listed = await create({ title: 'Listed Camp' })
    await as(coach)('events.publish', { eventId: listed.event.id })
    const cards = await as(stranger)('find.events', {})
    expect(cards).toHaveLength(1)
    expect(JSON.stringify(cards)).not.toContain('Racket')
  })

  it('a camp without What to bring shows none while the description is unchanged', async () => {
    const { coach, stranger, create } = await setup()
    const plain = await create({ bring: undefined })
    await as(coach)('events.publish', { eventId: plain.event.id })
    expect((await as(stranger)('events.view', { eventId: plain.event.id })).event).toMatchObject({ description: 'Three days of drills.', bring: null })
  })
})

describe('the full-camp mode keeps exactly one anchor option over every day, on the coach and the public read', () => {
  it('one option, every scheduled day, the camp price, and it stays one after a price change', async () => {
    const { coach, stranger, create } = await setup()
    const made = await create({})
    await as(coach)('events.publish', { eventId: made.event.id })
    const check = async (cents: number) => {
      for (const read of [await as(coach)('events.get', { eventId: made.event.id }), await as(stranger)('events.view', { eventId: made.event.id })]) {
        expect(read.options).toHaveLength(1)
        expect(read.options[0]).toMatchObject({ label: 'Whole camp', priceCents: cents, dayIds: read.days.map((d) => d.id) })
      }
      expect((await db.query(`SELECT 1 FROM event_options WHERE event_id = $1`, [made.event.id])).length).toBe(1)
    }
    await check(24000)
    await as(coach)('events.update', { eventId: made.event.id, pricing: { mode: 'full', priceCents: 26000 } })
    await check(26000)
  })
})

describe('native and catalog compatibility of the additive camp fields', () => {
  const fixture = (name: string) => JSON.parse(readFileSync(path.join(process.cwd(), 'ios-native/VamoKit/Tests/VamoKitTests/Fixtures', name), 'utf8'))

  it('the iOS EventView is synthesized Codable (unknown keys ignored) and reads pricing and bring only if they are there', () => {
    const swift = readFileSync(path.join(process.cwd(), 'ios-native/VamoKit/Sources/VamoKit/Events.swift'), 'utf8')
    const block = swift.slice(swift.indexOf('public struct EventView'), swift.indexOf('public struct EventDetail'))
    expect(block).not.toMatch(/init\(from|CodingKeys|keyDecodingStrategy/)
    expect(block).toContain('public let pricing: Pricing?')
    expect(block).toContain('public let pricePerDayCents: Int?')
    expect(block).toContain('public let bring: String?')
  })

  it('the live event objects keep every key the recorded iOS fixtures expect and add only pricing and bring; find cards are unchanged', async () => {
    const { coach, stranger, create } = await setup()
    const made = await create({})
    await as(coach)('events.publish', { eventId: made.event.id })
    const get = await as(coach)('events.get', { eventId: made.event.id })
    const view = await as(stranger)('events.view', { eventId: made.event.id })
    const keys = (o: object) => Object.keys(o).sort()
    for (const [name, live] of [['events.get.coach.json', get.event], ['events.view.guest.json', view.event]] as const) {
      const recorded = keys(fixture(name).event)
      const now = keys(live)
      expect(now.filter((k) => !recorded.includes(k)).sort(), name).toEqual(['bring', 'pricing'])
      expect(recorded.filter((k) => !now.includes(k)), name).toEqual([])
    }
    const cards = await as(stranger)('find.events', {})
    const recordedCard = keys(fixture('find.events.guest.json')[0] ?? fixture('find.events.guest.json').events?.[0] ?? {})
    if (recordedCard.length) expect(keys(cards[0]).filter((k) => !recordedCard.includes(k))).toEqual([])
  })

  it('the catalog documents the additive input and is regenerated (events.create takes pricing and bring, register is unchanged here)', () => {
    const catalog = JSON.parse(readFileSync(path.join(process.cwd(), 'docs/api/commands.json'), 'utf8'))
    const commands = Array.isArray(catalog) ? catalog : catalog.commands
    const find = (name: string) => commands.find((c: { name: string }) => c.name === name)
    const create = JSON.stringify(find('events.create').input)
    expect(create).toContain('pricing')
    expect(create).toContain('bring')
    expect(JSON.stringify(find('events.register').input)).not.toContain('dates')
  })
})
