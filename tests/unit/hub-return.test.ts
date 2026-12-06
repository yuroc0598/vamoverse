import { describe, expect, it } from 'vitest'
import { HUB_ORIGINS, hubBack, hubToolHref, isHubOrigin } from '@/lib/hub-return'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'

const ME = { href: '/me', label: ME_TABS_COPY.me }

describe('hub origins for the Paid hitting and Lessons tools', () => {
  it('knows exactly two origins, named as the hubs are', () => {
    expect(Object.keys(HUB_ORIGINS)).toEqual(['/hitting', '/lessons'])
    expect(HUB_ORIGINS['/hitting']).toBe('Paid hitting')
    expect(HUB_ORIGINS['/lessons']).toBe('Lessons')
    expect(ME_COPY.hitting).toBe('Paid hitting')
  })

  it('returns to the exact hub with its label, and nowhere else', () => {
    expect(hubBack('/hitting')).toEqual({ href: '/hitting', label: 'Paid hitting' })
    expect(hubBack('/lessons')).toEqual({ href: '/lessons', label: 'Lessons' })
  })

  it('defaults to Me when there is no origin', () => {
    expect(hubBack(undefined)).toEqual(ME)
    expect(hubBack(null)).toEqual(ME)
    expect(hubBack('')).toEqual(ME)
    expect(ME).toEqual({ href: '/me', label: 'Me' })
  })

  it('treats every other value as no origin: wrong case, extra characters, other routes, repeated values and look-alikes', () => {
    const others = ['/HITTING', '/Lessons', 'hitting', 'lessons', '/hitting/', '/hitting?x=1', '/hitting#a', ' /hitting', '/hitting ', '//hitting', '/lessons/1', '/students', '/me', '/calendar', '/money', '/settings/payouts',
      '//evil.example', 'https://evil.example/hitting', 'javascript:alert(1)', '/hitting\n', '/hitting%2F', '%2Fhitting', '/hitting\u0000', '/constructor', '/__proto__', 'toString', 'hasOwnProperty']
    for (const value of others) {
      expect(isHubOrigin(value), value).toBe(false)
      expect(hubBack(value), value).toEqual(ME)
    }
    expect(hubBack(['/hitting', '/hitting'])).toEqual(ME)
    expect(hubBack(['/hitting'])).toEqual(ME)
    expect(isHubOrigin(42)).toBe(false)
    expect(isHubOrigin(undefined)).toBe(false)
  })

  it('builds the tool link with the origin as an encoded query value, once, and keeps the path', () => {
    expect(hubToolHref('/settings/payouts', '/hitting')).toBe('/settings/payouts?from=%2Fhitting')
    expect(hubToolHref('/me/prices', '/lessons')).toBe('/me/prices?from=%2Flessons')
    expect(hubToolHref('/me/cancel-rules', '/hitting')).toBe('/me/cancel-rules?from=%2Fhitting')
    for (const hub of Object.keys(HUB_ORIGINS) as (keyof typeof HUB_ORIGINS)[]) {
      const url = new URL(hubToolHref('/me/prices', hub), 'http://localhost')
      expect(url.searchParams.getAll('from')).toEqual([hub])
      expect(hubBack(url.searchParams.get('from'))).toEqual({ href: hub, label: HUB_ORIGINS[hub] })
    }
  })
})
