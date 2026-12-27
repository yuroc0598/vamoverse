import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SignupForm } from '@/app/(public)/e/[id]/signup-form'
import { campFamily, campForm } from '../helpers/camp-form'

const head = readFileSync('src/app/(public)/e/[id]/page.tsx', 'utf8')

vi.mock('next/navigation', () => ({ usePathname: () => '/e/evt_1', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

const render = (group: string) => renderToStaticMarkup(createElement(SignupForm, campForm([campFamily('Leo Kim')], { 'Leo Kim': group })))

describe('camp kept days on web', () => {
  it('head shows the server daysLabel, not first to last', () => {
    expect(head).toContain('{e.daysLabel ?? (e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : \'\')}')
  })

  it('sign-up header names the chosen days that are still on, never a cancelled or another one', () => {
    expect(render('all')).toContain('Leo · Dec 21 and Dec 23 · 9 AM–3 PM')
    expect(render('monday')).toContain('Leo · Dec 21 · 9 AM–3 PM')
    expect(render('wednesday')).toContain('Leo · Dec 23 · 9 AM–3 PM')
    for (const group of ['all', 'monday', 'wednesday']) expect(render(group)).not.toContain('Dec 22')
  })
})
