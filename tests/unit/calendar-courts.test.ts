import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CourtsHeader } from '@/app/(app)/calendar/courts/courts-header'
import { calendarCourtsHref, calendarCourtsReturnHref } from '@/lib/calendar-courts'
import { addDays } from '@/lib/time'

const TODAY = '2026-12-05'

describe('the Calendar → Courts link and its way back', () => {
  it('opens the dedicated Courts page carrying the Calendar view, date and filter', () => {
    expect(calendarCourtsHref({ view: 'week', date: '2026-12-02' })).toBe('/calendar/courts?view=week&date=2026-12-02')
    expect(calendarCourtsHref({ view: 'day', date: '2026-12-02', who: null })).toBe('/calendar/courts?view=day&date=2026-12-02')
    expect(calendarCourtsHref({ view: 'list', date: TODAY, who: 'teach' })).toBe('/calendar/courts?view=list&date=2026-12-05&who=teach')
    expect(calendarCourtsHref({ view: 'month', date: TODAY, who: 'a&b=c' })).toBe('/calendar/courts?view=month&date=2026-12-05&who=a%26b%3Dc')
  })

  it('returns to the same Calendar view, date and filter when they were given', () => {
    expect(calendarCourtsReturnHref({ view: 'week', date: '2026-12-02' }, TODAY)).toBe('/calendar?view=week&date=2026-12-02')
    expect(calendarCourtsReturnHref({ view: 'month', date: '2026-12-31', who: 'teach' }, TODAY)).toBe('/calendar?view=month&date=2026-12-31&who=teach')
    expect(calendarCourtsReturnHref({ view: 'day', who: 'kid0' }, TODAY)).toBe('/calendar?view=day&who=kid0')
    expect(calendarCourtsReturnHref({ who: ' me ' }, TODAY)).toBe('/calendar?who=me')
    expect(calendarCourtsReturnHref({ view: 'list' }, TODAY)).toBe('/calendar?view=list')
    expect(calendarCourtsReturnHref({}, TODAY)).toBe('/calendar')
  })

  it('round-trips through the Calendar link the More menu builds', () => {
    for (const state of [{ view: 'week' as const, date: '2026-12-02', who: null }, { view: 'day' as const, date: '2026-12-05', who: 'teach' }, { view: 'month' as const, date: '2026-11-30', who: 'kid0' }, { view: 'list' as const, date: '2026-12-05', who: null }]) {
      const params = Object.fromEntries(new URL(calendarCourtsHref(state), 'https://app.invalid').searchParams)
      const expected = `/calendar?view=${state.view}&date=${state.date}${state.who ? `&who=${state.who}` : ''}`
      expect(calendarCourtsReturnHref(params, TODAY)).toBe(expected)
    }
  })

  it('never returns to an arbitrary address and drops anything that is not a Calendar view, date or short filter', () => {
    expect(calendarCourtsReturnHref({ view: 'bogus', date: 'junk', who: '' }, TODAY)).toBe('/calendar')
    expect(calendarCourtsReturnHref({ view: 'https://example.com', date: '2026-12-02/../..', who: '   ' }, TODAY)).toBe('/calendar')
    expect(calendarCourtsReturnHref({ view: ['week', 'day'], date: ['2026-12-02'], who: ['teach'] }, TODAY)).toBe('/calendar')
    expect(calendarCourtsReturnHref({ view: 'week', date: '2099-01-01' }, TODAY)).toBe(`/calendar?view=week&date=${addDays(TODAY, 366)}`)
    expect(calendarCourtsReturnHref({ view: 'week', date: '1999-01-01' }, TODAY)).toBe(`/calendar?view=week&date=${addDays(TODAY, -366)}`)
    expect(calendarCourtsReturnHref({ who: 'x'.repeat(201) }, TODAY)).toBe('/calendar')
    expect(calendarCourtsReturnHref({ who: '//evil.example' }, TODAY)).toBe('/calendar?who=%2F%2Fevil.example')
    for (const href of [calendarCourtsReturnHref({ view: '//evil.example', date: '//evil.example', who: 'https://evil.example' }, TODAY)]) expect(href.startsWith('/calendar')).toBe(true)
    expect(calendarCourtsReturnHref({ view: 7, date: null, who: {} }, TODAY)).toBe('/calendar')
  })

  it('Courts and Time between lessons live in Settings → Coaching now: no Calendar ⋯ entry points at them', () => {
    const routes = readFileSync('src/lib/app-routes.ts', 'utf8')
    expect(routes).toContain("'/calendar/gap', '/calendar/courts', ")
    expect(routes.match(/'\/calendar\/courts'/g)).toHaveLength(1)
    const calendar = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
    expect(calendar).not.toContain("from '@/lib/calendar-courts'")
    expect(calendar).not.toContain("from '@/lib/calendar-gap'")
    expect(calendar).toContain('moreItems={[]}')
    expect(calendar).not.toContain('public-page#courts')
    const settings = readFileSync('src/app/(app)/settings/page.tsx', 'utf8')
    expect(settings).toContain('/settings/coaching/courts')
    expect(settings).toContain('/settings/coaching/gap')
    expect(settings).toContain('/me/cancel-rules')
    const page = readFileSync('src/app/(app)/calendar/courts/page.tsx', 'utf8')
    expect(page).toContain('await requireProviderPage()')
    expect(page).toContain("run('courts.list', {})")
    expect(page).toContain("import { CourtsManager } from '../../settings/business/business-forms'")
    expect(page).toContain('calendarCourtsReturnHref({ view: params.view, date: params.date, who: params.who }, nav.today)')
    expect(page).not.toContain('public-page')
    expect(page).not.toContain('router')
    expect(readFileSync('src/app/(app)/me/public-page/page.tsx', 'utf8')).toContain('<CourtsManager courts={courts} />')
  })
})

describe('the Courts header keeps one visible Back to Calendar at every width', () => {
  const href = '/calendar?view=week&date=2026-12-02&who=teach'
  const html = renderToStaticMarkup(createElement(CourtsHeader, { href }))
  const link = /<a ([^>]*)>(.*?)<\/a>/.exec(html)!

  it('has exactly one link, to the preserved Calendar return href, with the Calendar name visible beside the chevron', () => {
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(link[1]).toContain('href="/calendar?view=week&amp;date=2026-12-02&amp;who=teach"')
    expect(link[1]).toContain('data-log="calendar.courts.back"')
    expect(link[2]).toMatch(/^<svg [^>]*aria-hidden="true"[^>]*>.*<\/svg><span>Calendar<\/span>$/)
    expect(html).not.toContain('sr-only')
    expect(html).not.toContain('not-sr-only')
    expect(html.indexOf('<a ')).toBeLessThan(html.indexOf('<h1'))
  })

  it('keeps a touch target of at least 44 points, as the link name is its own visible text', () => {
    const tokens = /class="([^"]*)"/.exec(link[1])![1].split(' ')
    for (const token of ['h-11', 'min-w-11', 'shrink-0', 'items-center', 'md:min-h-11']) expect(tokens, token).toContain(token)
    expect(tokens).not.toContain('w-11')
    expect(link[2].replace(/<[^>]*>/g, '')).toBe('Calendar')
  })

  it('shows the Courts title once, on one line that can shrink inside a 390 px row', () => {
    expect(html.match(/<h1 /g)).toHaveLength(1)
    const title = /<h1 class="([^"]*)">Courts<\/h1>/.exec(html)!
    const tokens = title[1].split(' ')
    for (const token of ['min-w-0', 'max-md:truncate', 'font-bold']) expect(tokens, token).toContain(token)
    const row = /<div class="([^"]*)"/.exec(html)![1].split(' ')
    for (const token of ['flex', 'min-h-11', 'items-center', 'max-md:px-4']) expect(row, token).toContain(token)
  })
})
