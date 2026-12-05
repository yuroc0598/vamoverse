import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { calendarGapHref, calendarReturnHref, gapOutcome, readSnapshot, snapshotOf, type GapResponse, type GapSnapshot } from '@/lib/calendar-gap'
import { GapChoice } from '@/app/(app)/calendar/gap/gap-choice'

const TODAY = '2026-12-04'
const sent: GapSnapshot = { gapMinutes: 0, revision: 4 }
const ok = (data: unknown, status = 200): GapResponse => ({ status, payload: { data } })
const err = (status: number, details?: Record<string, unknown>, message = 'Your calendar changed. Try again.'): GapResponse => ({ status, payload: { error: { message, code: 'conflict', details } } })

describe('the Time between lessons return and entry links', () => {
  it('builds the entry from the canonical view and date only', () => {
    expect(calendarGapHref({ view: 'week', date: '2026-12-02' })).toBe('/calendar/gap?view=week&date=2026-12-02')
  })

  it('returns to the same viewed Calendar and drops anything that is not a valid view or date', () => {
    expect(calendarReturnHref({ view: 'week', date: '2026-12-02' }, TODAY)).toBe('/calendar?view=week&date=2026-12-02')
    expect(calendarReturnHref({ view: 'month', date: '2026-12-31' }, TODAY)).toBe('/calendar?view=month&date=2026-12-31')
    expect(calendarReturnHref({ view: 'bogus', date: 'junk' }, TODAY)).toBe('/calendar')
    expect(calendarReturnHref({}, TODAY)).toBe('/calendar')
    expect(calendarReturnHref({ view: 'day' }, TODAY)).toBe('/calendar?view=day')
    expect(calendarReturnHref({ date: '2026-12-02' }, TODAY)).toBe('/calendar?date=2026-12-02')
    expect(calendarReturnHref({ view: ['week', 'day'], date: ['2026-12-02'] }, TODAY)).toBe('/calendar')
    expect(calendarReturnHref({ view: 'https://example.com', date: '2026-12-02/../..' }, TODAY)).toBe('/calendar')
    expect(calendarReturnHref({ view: 'week', date: '2099-01-01' }, TODAY)).toBe('/calendar?view=week&date=2027-12-05')
  })
})

describe('the gap snapshot is one coherent pair', () => {
  it('needs a 0, 15 or 30 gap and a whole non-negative revision together', () => {
    expect(snapshotOf({ gapMinutes: 15, revision: 7, days: [] })).toEqual({ gapMinutes: 15, revision: 7 })
    for (const bad of [null, undefined, 'x', {}, { gapMinutes: 10, revision: 1 }, { gapMinutes: 15 }, { revision: 1 }, { gapMinutes: 15, revision: -1 }, { gapMinutes: 15, revision: 1.5 }, { gapMinutes: '15', revision: 1 }]) expect(snapshotOf(bad)).toBeNull()
  })
})

describe('what one availability.setGap answer means', () => {
  it('a changed value saves only when the answer carries that value and a revision that did not go backwards', () => {
    expect(gapOutcome(ok({ unchanged: false, gapMinutes: 15, revision: 5 }), sent, 15)).toEqual({ kind: 'saved', snapshot: { gapMinutes: 15, revision: 5 } })
    expect(gapOutcome(ok({ gapMinutes: 30, revision: 5 }), sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(ok({ gapMinutes: 15, revision: 3 }), sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(ok({ gapMinutes: 15 }), sent, 15)).toEqual({ kind: 'unknown' })
  })

  it('a typed stale revision is authoritative state from one snapshot, never Saved', () => {
    expect(gapOutcome(err(409, { reason: 'stale_revision', field: 'none', gapMinutes: 15, revision: 5 }), sent, 15)).toEqual({ kind: 'stale', snapshot: { gapMinutes: 15, revision: 5 }, message: 'Your calendar changed. Try again.' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15, revision: 2 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'other', gapMinutes: 15, revision: 5 }), sent, 30)).toMatchObject({ kind: 'refused' })
  })

  it('a typed refusal changes nothing, and any ambiguous answer is unknown so the authority is reread', () => {
    expect(gapOutcome(err(400, { reason: 'range_invalid' }, 'Choose 1 to 42 days.'), sent, 15)).toEqual({ kind: 'refused', message: 'Choose 1 to 42 days.' })
    expect(gapOutcome(err(403, undefined, 'No.'), sent, 15)).toEqual({ kind: 'refused', message: 'No.' })
    expect(gapOutcome(null, sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(500, undefined, 'Something went wrong.'), sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome({ status: 400, payload: {} }, sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome({ status: 200, payload: {} }, sent, 15)).toEqual({ kind: 'unknown' })
  })

  it('a reread is accepted only as a usable snapshot that does not regress the known revision', () => {
    expect(readSnapshot(ok({ gapMinutes: 30, revision: 4 }), sent)).toEqual({ gapMinutes: 30, revision: 4 })
    expect(readSnapshot(ok({ gapMinutes: 30, revision: 9 }), sent)).toEqual({ gapMinutes: 30, revision: 9 })
    expect(readSnapshot(ok({ gapMinutes: 30, revision: 3 }), sent)).toBeNull()
    expect(readSnapshot(ok({ gapMinutes: 7, revision: 9 }), sent)).toBeNull()
    expect(readSnapshot(err(500), sent)).toBeNull()
    expect(readSnapshot(null, sent)).toBeNull()
  })
})

describe('the Time between lessons choices', () => {
  const html = renderToStaticMarkup(createElement(GapChoice, { initial: { gapMinutes: 15, revision: 3 }, today: TODAY }))
  const radios = [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => m[0])

  it('lists 0, 15 and 30 min in order as radios with exactly the authoritative value selected', () => {
    expect(radios).toHaveLength(3)
    expect(radios.map((r) => r.match(/value="(\d+)"/)![1])).toEqual(['0', '15', '30'])
    expect(radios.map((r) => /checked=""/.test(r))).toEqual([false, true, false])
    expect([...html.matchAll(/<span[^>]*>(\d+ min)<\/span>/g)].map((m) => m[1])).toEqual(['0 min', '15 min', '30 min'])
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="Time between lessons"')
  })

  it('has at least 44px targets, starts unlocked and shows no saved message', () => {
    expect([...html.matchAll(/<label[^>]*class="[^"]*min-h-11/g)]).toHaveLength(3)
    expect(html).not.toContain('disabled')
    expect(html).not.toContain('Saved')
  })
})

describe('the Time between lessons wiring', () => {
  const choice = readFileSync('src/app/(app)/calendar/gap/gap-choice.tsx', 'utf8')
  const page = readFileSync('src/app/(app)/calendar/gap/page.tsx', 'utf8')
  const calendar = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')

  it('dispatches one setGap per different choice, never for the same value, with no retry, auto-pop or optimistic state', () => {
    expect(choice.match(/send\('availability\.setGap'/g)).toHaveLength(1)
    expect(choice).toContain("if (phase !== 'idle' || value === snapshot.gapMinutes) return")
    expect(choice).toContain('revision: sent.revision')
    expect(choice.match(/setSnapshot\(/g)).toHaveLength(3)
    expect(choice.indexOf("send('availability.setGap'")).toBeLessThan(choice.indexOf('setSnapshot(outcome.snapshot)'))
    for (const banned of ['useRouter', 'router.', 'history.back', 'setInterval', 'setTimeout', 'while (', 'for (', 'retry']) expect(choice).not.toContain(banned)
    expect(choice).toContain('checked={snapshot.gapMinutes === minutes}')
    expect(choice).toContain('<fieldset disabled={locked}')
  })

  it('reads the pair from one availability.days day for the signed-in provider and returns by a validated Calendar link', () => {
    expect(page).toContain('await requireProviderPage()')
    expect(page.match(/'availability\.days'/g)).toHaveLength(1)
    expect(page).toContain("run('availability.days', { from: nav.today, to: nav.today })")
    expect(page).toContain('calendarReturnHref({ view: params.view, date: params.date }, nav.today)')
    expect(page).not.toContain('role:')
    expect(page).not.toContain('searchParams.then')
  })

  it('keeps Courts first and adds Time between lessons second from the canonical view and date', () => {
    expect(calendar).toContain("moreItems={[COURTS_ITEM, { href: calendarGapHref(state), label: COACH_CALENDAR_COPY.gap }]}")
    expect(calendar).toContain("const COURTS_ITEM = { href: '/me/public-page#courts', label: COACH_CALENDAR_COPY.courts }")
  })
})
