import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CourtsManager } from '@/app/(app)/settings/business/business-forms'
import type { Court } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const court = (id: string, name: string): Court => ({ id, name, active: true, address: null, bookingNote: null, bookingUrl: null, latitude: null, longitude: null, notes: null, placeId: null, sortOrder: 0 })

describe('home courts: drag, arrows, first choice, rename on tap, remove asks first', () => {
  const html = (courts: Court[] = [court('c1', 'Ace'), court('c2', 'Zed')]) =>
    renderToStaticMarkup(createElement(CourtsManager, { courts }))

  it('rows have a drag handle, the tap-to-rename name, red Remove words and 44px arrows', () => {
    const m = html()
    expect(m).toContain('lucide-grip-vertical')
    expect(m).toContain('>Ace<')
    expect(m).toContain('>Zed<')
    expect(m).toContain('>Remove<')
    expect(m).toContain('text-emerald-pearl-alert-red')
    expect(m.match(/aria-label="Move [^"]* (up|down)"/g)).toHaveLength(4)
    expect(m.match(/h-11 w-11/g)?.length).toBeGreaterThanOrEqual(4)
    expect(m).toContain('First choice')
    expect(m.indexOf('First choice')).toBeGreaterThan(m.indexOf('>Ace<'))
    expect(m.indexOf('First choice')).toBeLessThan(m.indexOf('>Zed<'))
  })

  it('pales the arrows that cannot move and asks before removing', () => {
    const m = html()
    expect(m).toContain('text-emerald-pearl-line')
    const src = readFileSync('src/app/(app)/settings/business/business-forms.tsx', 'utf8')
    expect(src).toContain("C.removeTitle.replace('{name}', court.name)")
    expect(src).toContain("tones: { yes: 'danger' }")
    expect(src).toContain('courtRemoved')
  })

  it('opens rename and add in sheets, and says so without courts', () => {
    const m = html()
    expect(m).toContain('>+ Add a court<')
    expect(m).not.toContain('role="dialog"')
    expect(html([])).toContain('No home courts yet.')
  })
})
