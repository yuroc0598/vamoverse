import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignupForm } from '@/app/(public)/e/[id]/signup-form'
import { campFamily, campForm } from '../helpers/camp-form'

vi.mock('next/navigation', () => ({ usePathname: () => '/e/evt_1', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

const form = readFileSync('src/app/(public)/e/[id]/signup-form.tsx', 'utf8')

const BEFORE = new Date('2026-12-10T09:00:00-08:00')

describe('signup sheet', () => {
  beforeEach(() => { vi.useFakeTimers({ now: BEFORE, toFake: ['Date'] }) })
  afterEach(() => { vi.useRealTimers() })
  it('shows the cancelling rule under the total, a line for each child whose first day is another one', () => {
    const rules = (picked: Record<string, string>, more = {}) => {
      const page = renderToStaticMarkup(createElement(SignupForm, { ...campForm([campFamily('Leo Kim'), campFamily('Noah Kim')], picked), ...more }))
      return [...page.matchAll(/<p class="whitespace-pre-line text-sm text-muted-foreground">([^<]*)<\/p>/g)].map((m) => m[1].split('\n'))
    }
    const [two] = rules({ 'Leo Kim': 'monday', 'Noah Kim': 'wednesday' })
    expect(two).toHaveLength(2)
    expect(two[0]).toContain('Leo: free to cancel until Mon, Dec 14 at 9 AM.')
    expect(two[1]).toContain('Noah: free to cancel until Wed, Dec 16 at 9 AM.')
    const [same] = rules({ 'Leo Kim': 'monday', 'Noah Kim': 'all' })
    expect(same).toHaveLength(1)
    expect(same[0]).toContain('Free to cancel until Mon, Dec 14 at 9 AM.')
    expect(rules({ 'Leo Kim': 'monday' }, { kind: 'match' })).toEqual([])
    expect(form).toContain('{kind !== \'camp\' && refundSummary && <div className="text-muted-foreground">{refundSummary}</div>}')
  })
  it('opens nothing with no player ticked', () => {
    expect(form).toContain('disabled={busy || capacityBlocked || !entries.length')
  })
})
