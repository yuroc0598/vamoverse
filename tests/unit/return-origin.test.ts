import { describe, expect, it } from 'vitest'
import { knownOriginBack, listOriginPath, moneyOrigin, originBack, parseMoneyView, validMoneyOrigin } from '@/lib/return-origin'

describe('the Money return origin', () => {
  it('parses only the two real Money views', () => {
    expect(parseMoneyView('pending')).toBe('pending')
    expect(parseMoneyView('completed')).toBe('completed')
    for (const bad of [undefined, null, '', 'Pending', 'all', ['pending'], 7, '../money']) expect(parseMoneyView(bad)).toBeNull()
  })

  it('builds the bare Money page, or the page with its view', () => {
    expect(moneyOrigin(null)).toBe('/money')
    expect(moneyOrigin(undefined)).toBe('/money')
    expect(moneyOrigin('pending')).toBe('/money?view=pending')
    expect(moneyOrigin('completed')).toBe('/money?view=completed')
  })

  it('rebuilds Money from its validated view only and drops every other key', () => {
    expect(validMoneyOrigin('/money?view=completed')).toBe('/money?view=completed')
    expect(validMoneyOrigin('/money?view=pending&junk=1&next=https%3A%2F%2Fevil.example')).toBe('/money?view=pending')
    expect(validMoneyOrigin('/money?view=bogus')).toBe('/money')
    expect(validMoneyOrigin('/money')).toBe('/money')
    expect(validMoneyOrigin('/money?month=2026-12')).toBe('/money')
    expect(validMoneyOrigin('/money?view=completed#frag')).toBe('/money?view=completed')
    expect(validMoneyOrigin(`/money?view=completed&${'a=1&'.repeat(100)}`)).toBe('/money')
  })

  it('rejects anything that is not the Money page itself', () => {
    for (const bad of [undefined, null, '', 'money', '/moneyx', '/money/how-i-get-paid', '/money/', '//evil.example/money', 'https://evil.example/money', 'javascript:alert(1)', '/calendar?view=day', '/lessons', '\\money', '/Money']) {
      expect(validMoneyOrigin(bad as string | undefined | null), String(bad)).toBeNull()
    }
  })
})

describe('the actual Back from a detail page', () => {
  const fallback = { href: '/fallback', label: 'Fallback' }

  it('restores a rebuilt Calendar caller, then a rebuilt Money caller, in that order', () => {
    expect(originBack('/calendar?view=list', fallback)).toEqual({ href: '/calendar?view=list', label: 'Calendar' })
    expect(originBack('/calendar?view=week&date=2026-12-09&who=teach&evil=1', fallback)).toEqual({ href: '/calendar?view=week&date=2026-12-09&who=teach', label: 'Calendar' })
    expect(originBack('/money?view=completed&evil=1', fallback)).toEqual({ href: '/money?view=completed', label: 'Money' })
    expect(originBack('/money', fallback)).toEqual({ href: '/money', label: 'Money' })
  })

  it('keeps the old fallback when there is no origin and the old generic Back for other local callers', () => {
    expect(originBack(undefined, fallback)).toEqual(fallback)
    expect(originBack('', fallback)).toEqual(fallback)
    expect(originBack('/messages/thr_1', fallback)).toEqual({ href: '/messages/thr_1', label: 'Chat' })
    expect(originBack('/students', fallback)).toMatchObject({ href: '/students' })
  })

  it('rejects an unsafe origin and falls back instead of following it', () => {
    for (const bad of ['//evil.example', 'https://evil.example/money', 'javascript:alert(1)', 'evil', '\\\\evil']) {
      expect(originBack(bad, fallback), bad).toEqual(fallback)
    }
    expect(originBack('/calendar?view=bogus&date=2026-02-31', fallback)).toEqual({ href: '/calendar', label: 'Calendar' })
  })
})

describe('Calendar List detail links', () => {
  const origin = '/calendar?view=list'

  it('adds the origin to a session or a camp detail only', () => {
    expect(listOriginPath('/sessions/ses_1', origin)).toBe('/sessions/ses_1?from=%2Fcalendar%3Fview%3Dlist')
    expect(listOriginPath('/events/evt_1', origin)).toBe('/events/evt_1?from=%2Fcalendar%3Fview%3Dlist')
  })

  it('leaves every other path, a bare origin, a nested route and a query path alone', () => {
    for (const path of ['/b/bkg_1', '/r/reg_1', '/offerings/ofr_1', '/events/evt_1/days/day_1', '/sessions/ses_1/extra', '/sessions/ses_1?x=1', '/sessions/', '/messages/thr_1', '/money', '/find']) {
      expect(listOriginPath(path, origin), path).toBe(path)
    }
    expect(listOriginPath('/sessions/ses_1', undefined)).toBe('/sessions/ses_1')
    expect(listOriginPath('/sessions/ses_1', '')).toBe('/sessions/ses_1')
  })
})

describe('the strict caller Back used by the camp page', () => {
  it('knows only a rebuilt Calendar or Money caller and nothing else', () => {
    expect(knownOriginBack('/calendar?view=list&evil=1')).toEqual({ href: '/calendar?view=list', label: 'Calendar' })
    expect(knownOriginBack('/money?view=completed&evil=1')).toEqual({ href: '/money?view=completed', label: 'Money' })
    for (const other of [undefined, null, '', '/messages/thr_1', '/moneyx', '/students', '//evil.example', 'https://evil.example']) {
      expect(knownOriginBack(other as string | undefined | null), String(other)).toBeNull()
    }
  })
})
