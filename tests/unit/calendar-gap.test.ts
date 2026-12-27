import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { calendarReturnHref, gapOutcome, readOutcome, snapshotOf, type GapResponse, type GapSnapshot } from '@/lib/calendar-gap'
import { GapChoice } from '@/app/(app)/calendar/gap/gap-choice'
import { GapHeader } from '@/app/(app)/calendar/gap/gap-header'

const TODAY = '2026-12-04'
const sent: GapSnapshot = { gapMinutes: 0, revision: 4 }
const ok = (data: unknown, status = 200): GapResponse => ({ status, payload: { data } })
const err = (status: number, details?: Record<string, unknown>, message = 'Your calendar changed. Try again.'): GapResponse => ({ status, payload: { error: { message, code: 'conflict', details } } })

describe('the Time between lessons return and entry links', () => {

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
  it('needs a 0 to 175 step-5 gap and a whole non-negative revision together', () => {
    expect(snapshotOf({ gapMinutes: 15, revision: 7, days: [] })).toEqual({ gapMinutes: 15, revision: 7 })
    expect(snapshotOf({ gapMinutes: 95, revision: 7, days: [] })).toEqual({ gapMinutes: 95, revision: 7 })
    for (const bad of [null, undefined, 'x', {}, { gapMinutes: 7, revision: 1 }, { gapMinutes: 180, revision: 1 }, { gapMinutes: -5, revision: 1 }, { gapMinutes: 12.5, revision: 1 }, { gapMinutes: 15 }, { revision: 1 }, { gapMinutes: 15, revision: -1 }, { gapMinutes: 15, revision: 1.5 }, { gapMinutes: 15, revision: 2 ** 53 }, { gapMinutes: 15, revision: Number.MAX_SAFE_INTEGER + 2 }, { gapMinutes: 15, revision: Number.NaN }, { gapMinutes: '15', revision: 1 }]) expect(snapshotOf(bad)).toBeNull()
  })
})

describe('what one availability.setGap answer means', () => {
  it('a changed value saves only when the answer says changed, carries that value and advances the revision', () => {
    expect(gapOutcome(ok({ unchanged: false, gapMinutes: 15, revision: 5 }), sent, 15)).toEqual({ kind: 'saved', snapshot: { gapMinutes: 15, revision: 5 } })
    for (const data of [
      { unchanged: true, gapMinutes: 15, revision: 5 },
      { unchanged: false, gapMinutes: 15, revision: 4 },
      { unchanged: false, gapMinutes: 15, revision: 3 },
      { unchanged: false, gapMinutes: 30, revision: 5 },
      { gapMinutes: 15, revision: 5 },
      { unchanged: 'false', gapMinutes: 15, revision: 5 },
      { unchanged: false, gapMinutes: 15 },
      { unchanged: false, gapMinutes: 15, revision: 2 ** 53 },
      { unchanged: false, gapMinutes: 7, revision: 5 },
      null,
      'ok',
    ]) expect(gapOutcome(ok(data), sent, 15), JSON.stringify(data)).toEqual({ kind: 'unknown' })
  })

  it('a typed stale revision is authoritative state from one snapshot that is strictly newer, never Saved', () => {
    expect(gapOutcome(err(409, { reason: 'stale_revision', field: 'none', gapMinutes: 15, revision: 5 }), sent, 15)).toEqual({ kind: 'stale', snapshot: { gapMinutes: 15, revision: 5 }, message: 'Your calendar changed. Try again.' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15, revision: 4 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15, revision: 2 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'stale_revision', gapMinutes: 15, revision: 2 ** 53 }), sent, 30)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(409, { reason: 'other', gapMinutes: 15, revision: 5 }), sent, 30)).toMatchObject({ kind: 'refused' })
  })

  it('a lost session or permission is a denial, a typed refusal changes nothing, and any ambiguous answer is unknown so the authority is reread', () => {
    expect(gapOutcome(err(401, { reason: 'session_changed' }, 'Please sign in again.'), sent, 15)).toEqual({ kind: 'denied' })
    expect(gapOutcome(err(403, undefined, 'No.'), sent, 15)).toEqual({ kind: 'denied' })
    expect(gapOutcome(err(400, { reason: 'range_invalid' }, 'Choose 1 to 42 days.'), sent, 15)).toEqual({ kind: 'refused', message: 'Choose 1 to 42 days.' })
    expect(gapOutcome(null, sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome(err(500, undefined, 'Something went wrong.'), sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome({ status: 400, payload: {} }, sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome({ status: 200, payload: {} }, sent, 15)).toEqual({ kind: 'unknown' })
  })

  it('a reread is accepted only as a usable snapshot that does not regress the known revision, and a denial locks', () => {
    expect(readOutcome(ok({ gapMinutes: 30, revision: 4 }), sent)).toEqual({ kind: 'read', snapshot: { gapMinutes: 30, revision: 4 } })
    expect(readOutcome(ok({ gapMinutes: 30, revision: 9 }), sent)).toEqual({ kind: 'read', snapshot: { gapMinutes: 30, revision: 9 } })
    for (const bad of [ok({ gapMinutes: 30, revision: 3 }), ok({ gapMinutes: 7, revision: 9 }), ok({ gapMinutes: 30, revision: 2 ** 53 }), err(500), err(404), null]) expect(readOutcome(bad, sent)).toEqual({ kind: 'unusable' })
    expect(readOutcome(err(401), sent)).toEqual({ kind: 'denied' })
    expect(readOutcome(err(403), sent)).toEqual({ kind: 'denied' })
  })
})

describe('a parsed body that is not an object is handled without throwing', () => {
  const bodies: unknown[] = [null, undefined, [], 'x', 5, true, { error: null }, { error: 'x' }, { error: { details: null, message: 5 } }, { data: null }, { data: 'x' }]
  it('never throws in either direction, and never claims Saved or a stale snapshot', () => {
    for (const payload of bodies) for (const status of [200, 201, 400, 409, 500, 0]) {
      const out = gapOutcome({ status, payload }, sent, 15)
      expect(['unknown', 'refused', 'denied'], `${status} ${JSON.stringify(payload)}`).toContain(out.kind)
      expect(readOutcome({ status, payload }, sent).kind, `${status} ${JSON.stringify(payload)}`).toBe('unusable')
    }
    expect(gapOutcome({ status: 401, payload: null }, sent, 15)).toEqual({ kind: 'denied' })
    expect(readOutcome({ status: 403, payload: null }, sent)).toEqual({ kind: 'denied' })
  })

  it('a refusal needs a string message', () => {
    expect(gapOutcome({ status: 400, payload: { error: { message: 5 } } }, sent, 15)).toEqual({ kind: 'unknown' })
    expect(gapOutcome({ status: 409, payload: { error: { details: 'x', message: 'm' } } }, sent, 15)).toEqual({ kind: 'refused', message: 'm' })
  })
})

describe('the Time between lessons choices', () => {
  const html = renderToStaticMarkup(createElement(GapChoice, { initial: { gapMinutes: 15, revision: 3 }, today: TODAY, chatBoundary: 'boundary-1' }))
  const radios = [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => m[0])

  it('lists 0, 15 and 30 min in order as radios with exactly the authoritative value selected', () => {
    expect(radios).toHaveLength(3)
    expect(radios.map((r) => r.match(/value="(\d+)"/)![1])).toEqual(['0', '15', '30'])
    expect(radios.map((r) => /checked=""/.test(r))).toEqual([false, true, false])
    expect([...html.matchAll(/<span[^>]*>(\d+ min)<\/span>/g)].map((m) => m[1])).toEqual(['0 min', '15 min', '30 min'])
    expect(html.match(/<label[^>]*class="[^"]*"/g)!.map((l) => /bg-\[#fff1e8\]/.test(l))).toEqual([false, true, false])
    expect([...html.matchAll(/<span aria-hidden="true"[^>]*class="([^"]*)"/g)].map((m) => m[1].includes('rounded-[5px]'))).toEqual([true, true, true])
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
  const controller = readFileSync('src/lib/calendar-gap.ts', 'utf8')

  it('wires the controller, with controlled radios and no retry, auto-pop or optimistic state in the component', () => {
    expect(choice).toContain('new GapController(initial, today, chatBoundary, sendGap, setView)')
    expect(choice).toContain('const selected = snapshot.gapMinutes === minutes')
    expect(choice).toContain('checked={selected}')
    expect(choice).toContain('<fieldset disabled={locked}')
    expect(choice).toContain('controller.close()')
    for (const banned of ['useRouter', 'router.', 'history.back', 'setInterval', 'setTimeout', 'while (', 'for (', 'retry', 'toast']) expect(choice).not.toContain(banned)
    expect(controller.match(/this\.dispatch\('availability\.setGap'/g)).toHaveLength(1)
  })

  it('reads the pair from one availability.days day for the signed-in provider and returns by a validated Calendar link', () => {
    expect(page).toContain('await requireProviderPage()')
    expect(page.match(/listAvailability/g)).toHaveLength(2)
    expect(page).toContain('ask(listAvailability, { query: { from: nav.today, to: nav.today } })')
    expect(page).toContain('calendarReturnHref({ view: params.view, date: params.date }, nav.today)')
    expect(page).not.toContain('role:')
    expect(page).not.toContain('searchParams.then')
  })

  it('retires the Calendar ⋯ entries: Courts and Time between lessons live in Settings → Coaching', () => {
    expect(calendar).toContain('moreItems={[]}')
    expect(calendar).not.toContain('calendarCourtsHref(state)')
    expect(calendar).not.toContain('calendarGapHref(state)')
    expect(calendar).not.toContain('COURTS_ITEM')
    expect(calendar).not.toContain('/me/public-page')
  })
})

describe('the Time between lessons header and rows keep one real control each at every width', () => {
  const header = renderToStaticMarkup(createElement(GapHeader, { href: '/calendar?view=week&date=2026-12-02' }))
  const rows = renderToStaticMarkup(createElement(GapChoice, { initial: { gapMinutes: 30, revision: 2 }, today: TODAY, chatBoundary: 'b' }))

  it('has one Back link with the validated href and the visible-from-md Calendar label, and one title', () => {
    expect(header.match(/<a /g)).toHaveLength(1)
    expect(header.match(/<h1/g)).toHaveLength(1)
    expect(header).toContain('href="/calendar?view=week&amp;date=2026-12-02"')
    expect(header).toContain('<span class="sr-only md:not-sr-only">Calendar</span>')
    expect(header).not.toContain('aria-label')
    expect(header).toContain('>Time between lessons</h1>')
    expect(header.indexOf('<a ')).toBeLessThan(header.indexOf('<h1'))
  })

  it('makes the mobile chevron at least 44 by 44 and puts the decorative markers in CSS only', () => {
    expect(header).toContain('flex h-11 w-11 shrink-0 items-center justify-center')
    expect(header).not.toContain('w-9')
    expect(rows.match(/<input /g)).toHaveLength(3)
    expect(rows.match(/<label /g)).toHaveLength(3)
    expect(rows.match(/type="radio"/g)).toHaveLength(3)
    expect(rows.match(/<fieldset/g)).toHaveLength(1)
    expect([...rows.matchAll(/<span aria-hidden="true"[^>]*class="([^"]*md:hidden[^"]*)"/g)]).toHaveLength(3)
    expect([...rows.matchAll(/<svg(?=[^>]*aria-hidden="true")(?=[^>]*max-md:hidden)[^>]*>/g)]).toHaveLength(3)
  })
})
