import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { FIND_CARD_COPY, KIND_LABELS, OFFERING_KINDS, PRICE_SHEET_COPY, RATE_LABELS, SELECTABLE_KINDS, kindNoun, presentedKind } from '@/lib/format'
import { addDays, todayIn } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)
const TERM = /semi[-\s]private/i

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

describe('Group replaces the retired Semi-private wording', () => {
  it('presents a legacy two-to-four player lesson as Group while one-player stays Private and the stored enum is unchanged', () => {
    expect(OFFERING_KINDS).toEqual(['private', 'semi_private', 'group', 'hitting'])
    expect(presentedKind('semi_private')).toBe('group')
    expect(presentedKind('private')).toBe('private')
    expect(presentedKind('hitting')).toBe('hitting')
    expect(KIND_LABELS).toEqual({ private: 'Private lesson', semi_private: 'Group lesson', group: 'Group lesson', hitting: 'Paid hitting' })
    expect(kindNoun('semi_private')).toBe('group lesson')
    expect(FIND_CARD_COPY.what.semi_private).toBe('Group')
  })

  it('offers only Private, Group and Paid hitting when creating a lesson, and keeps the legacy rate on its own distinct label', () => {
    expect([...SELECTABLE_KINDS]).toEqual(['private', 'group', 'hitting'])
    expect(new Set(SELECTABLE_KINDS.map((k) => KIND_LABELS[k])).size).toBe(SELECTABLE_KINDS.length)
    expect(RATE_LABELS.semi_private).toBe('Group lesson, up to 4 players')
    expect(RATE_LABELS.semi_private).not.toBe(RATE_LABELS.group)
    expect(PRICE_SHEET_COPY.semiPrivate).toBe(RATE_LABELS.semi_private)
  })

  it('has no Semi-private wording in any source string, script or generated catalog', () => {
    const offenders: string[] = []
    const DATA_MATCHERS = ['src/server/modules/payments/order-status.ts:19']
    for (const file of [...sources('src'), ...sources('scripts')]) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (TERM.test(line) && !DATA_MATCHERS.includes(`${file}:${i + 1}`)) offenders.push(`${file}:${i + 1}`) })
    }
    for (const m of DATA_MATCHERS) expect(readFileSync(m.split(':')[0], 'utf8').split('\n')[Number(m.split(':')[1]) - 1]).toMatch(TERM)
    for (const file of ['docs/api/strings.json', 'docs/api/commands.json', 'ios-native/VamoKit/Sources/VamoKit/Resources/strings.json']) {
      if (TERM.test(readFileSync(file, 'utf8'))) offenders.push(file)
    }
    expect(offenders).toEqual([])
    const strings = JSON.parse(readFileSync('docs/api/strings.json', 'utf8')).labels
    expect(strings.offeringKind.semi_private).toBe('Group lesson')
    expect(strings.offeringKindSelectable).toEqual({ private: 'Private lesson', group: 'Group lesson', hitting: 'Paid hitting' })
    expect(strings.offeringRate.semi_private).toBe('Group lesson, up to 4 players')
  })

  it('still creates and books a stored semi_private lesson with the same size limits, and the card and typeText say Group', async () => {
    const alex = await makeProvider('Alex Rivera')
    const made = await makeSeries(alex, { kind: 'semi_private', title: 'Pair lesson', capacity: 2, priceCents: 6000, methods: ['cash'], startDate: day(3), repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    const both = (await as(maya)('find.search', { what: ['semi_private'] })).sessions
    expect(both).toMatchObject([{ title: 'Pair lesson', typeText: 'Group lesson · 2 players', priceText: '$60' }])
    await as(maya)('bookings.create', { sessionId: made.sessionIds[0] })
    const err = await as(alex)('offerings.create', { kind: 'semi_private', title: 'Too big', capacity: 5, priceCents: 6000, methods: ['cash'], startDate: day(4), startTime: '10:00', durationMinutes: 60, holidays: 'keep', allowOverlap: true } as never).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe('A lesson of this size takes 2–4 players.')
    expect((err as Error).message).not.toMatch(TERM)
  })

  it('labels the legacy two-to-four player rate on a coach page as a Group price', async () => {
    const alex = await makeProvider('Alex Rivera')
    await as(alex)('provider.update', { ratePrivateCents: 9000, rateSemiPrivateCents: 6000, rateGroupCents: 4000 })
    const page = await as(await makeUser('Maya Chen'))('find.page', { slug: 'alex-rivera' })
    expect(page.prices.map((p) => p.label)).toEqual(['Private', 'Group, up to 4 players', 'Group'])
    expect(page.prices.map((p) => p.priceText)).toEqual(['$90', '$60', '$40'])
  })
})
