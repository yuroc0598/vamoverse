import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { pendingGroups } from '@/server/modules/payments/order-status'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) ? [full] : []
  })
}
const text = (file: string) => readFileSync(file, 'utf8')

describe('the Money projection is isolated from other readers (bounded source assertions)', () => {
  it('only Money and its exact-order reminder reuse early eligibility; the other pendingGroups callers stay unchanged', () => {
    const files = walk('src')
    expect(files.filter((f) => /\{\s*early:\s*true\s*\}/.test(text(f))).sort()).toEqual([
      'src/server/modules/calendar/todo-list.ts', 'src/server/modules/payments/ledger.ts', 'src/server/modules/payments/order-reminder.ts',
    ])
    expect(files.filter((f) => /opts\.early\s*===\s*true/.test(text(f))).sort()).toEqual(['src/server/modules/payments/order-status.ts'])
    expect(files.filter((f) => text(f).includes('EARLY_COACH_SQL')).sort()).toEqual(['src/server/modules/bookings/owed.ts', 'src/server/modules/payments/order-status.ts'])
    expect(text('src/server/modules/bookings/owed.ts')).toContain('export const COACH_OWED_SQL = `(${OWED_SQL}) AND ${PAY_OPEN_SQL}`')
    const callers = files.filter((f) => /\bpendingGroups\(/.test(text(f)) && f !== 'src/server/modules/payments/order-status.ts').sort()
    expect(callers).toEqual(['src/server/modules/calendar/list.ts', 'src/server/modules/calendar/todo-list.ts', 'src/server/modules/payments/ledger.ts', 'src/server/modules/payments/order-reminder.ts'])
    expect(text('src/server/modules/payments/order-reminder.ts')).toContain('pendingGroups(t, actor, scope, { early: true })')
    expect(text('src/server/modules/calendar/list.ts')).not.toMatch(/early/i)
    const internal = text('src/server/modules/payments/order-status.ts').match(/pendingGroups\([^)]*\)/g) ?? []
    expect(internal.filter((c) => !c.startsWith('pendingGroups(db: Db')).filter((c) => c.includes('early'))).toEqual([])
    expect(internal.filter((c) => !c.startsWith('pendingGroups(db: Db')).length).toBeGreaterThan(0)
  })
})

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  return { coach, dave, noah, leo, lesson }
}

describe('option on and off', () => {
  it('the payer’s groups are identical, the coach’s non-early groups are identical, and the option adds exactly the early booking', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const open = await lesson({ startTime: '08:00' })
    const future = await lesson({ startTime: '11:00', startDate: daysFromToday(6) })
    const a = await as(dave)('bookings.create', { sessionId: open, playerIds: [noah], method: 'venmo' })
    const b = await as(dave)('bookings.create', { sessionId: future, playerIds: [leo], method: 'cash' })
    await startSession(open)
    const coachViewer = { userId: coach.userId, providerId: coach.providerId }
    const payerViewer = { userId: dave.userId, providerId: null }
    const [payerOff, payerOn] = [await pendingGroups(db, payerViewer), await pendingGroups(db, payerViewer, undefined, { early: true })]
    expect(JSON.stringify(payerOn)).toBe(JSON.stringify(payerOff))
    const [off, on] = [await pendingGroups(db, coachViewer), await pendingGroups(db, coachViewer, undefined, { early: true })]
    expect(off.omitted).toBe(on.omitted)
    expect(off.groups.map((g) => g.status.ref)).toEqual([a.booking.id])
    const added = on.groups.filter((g) => !off.groups.some((o) => o.status.ref === g.status.ref))
    expect(added.map((g) => g.status.ref)).toEqual([b.booking.id])
    for (const group of off.groups) {
      const same = on.groups.find((g) => g.status.ref === group.status.ref)!
      expect(JSON.stringify(same)).toBe(JSON.stringify(group))
    }
    expect(on.groups.length - off.groups.length).toBe(1)
  })
})

describe('Calendar regression: the early rows never reach Calendar or the shared status read', () => {
  it('calendar.list for the coach and the payer shows the same pay status with the early row present as the default (non-early) status read implies, and reading the ledger changes nothing in it', async () => {
    const { coach, dave, noah, lesson } = await world()
    const future = await lesson({ startDate: daysFromToday(3), startTime: '10:00' })
    await as(dave)('bookings.create', { sessionId: future, playerIds: [noah], method: 'cash' })
    const range = { from: daysFromToday(0), to: daysFromToday(10), timezone: 'America/Los_Angeles' }
    const before = { coach: JSON.stringify(await as(coach)('calendar.list', range)), payer: JSON.stringify(await as(dave)('calendar.list', range)) }
    expect((await as(coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pendingCount).toBe(1)
    expect((await pendingGroups(db, { userId: coach.userId, providerId: coach.providerId })).groups).toEqual([])
    expect({ coach: JSON.stringify(await as(coach)('calendar.list', range)), payer: JSON.stringify(await as(dave)('calendar.list', range)) }).toEqual(before)
    const items = (await as(dave)('calendar.list', range)).items
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) expect((item as { pay?: { key?: string } }).pay?.key).not.toBe('sent')
  })
})
