import { expect, it } from 'vitest'
import { appLinkFor, clientDisplayFor, safeReturnPath } from '@/web/links'
import { previousMonthOf } from '@/web/money'

it.each([
  ['Claude', ['https://claude.ai/api/mcp/auth_callback'], { name: 'Claude', verified: true, hosts: ['claude.ai'] }],
  ['Mix', ['https://chatgpt.com/a', 'https://CHATGPT.COM/b'], { name: 'Mix', verified: true, hosts: ['chatgpt.com'] }],
  ['Claude', ['https://evil.com/cb', 'https://claude.ai/x'], { name: 'Claude', verified: false, hosts: ['evil.com', 'claude.ai'] }],
  ['Claude', ['https://claude.ai.evil.com/cb'], { name: 'Claude', verified: false, hosts: ['claude.ai.evil.com'] }],
  ['X', ['notaurl', 'https://a.com/1', 'https://a.com/2'], { name: 'X', verified: false, hosts: ['a.com'] }],
  ['Solo', [], { name: 'Solo', verified: false, hosts: [] }],
])('shows an assistant called %s with %j together with the sites it belongs to', (name, uris, shown) => {
  expect(clientDisplayFor(name, uris)).toEqual(shown)
})

it('goes back only to a page of this website after a payment', () => {
  expect(safeReturnPath('/money')).toBe('/money')
  for (const to of ['/no-such-page', 'https://evil.example/money', '//evil.example', '', null, undefined]) expect(safeReturnPath(to)).toBe('/today')
  expect(appLinkFor('/money')).toBe('vamoverse://money')
})

it('knows the month before', () => {
  expect(previousMonthOf('2026-01')).toBe('2025-12')
  expect(previousMonthOf('2026-12')).toBe('2026-11')
})
