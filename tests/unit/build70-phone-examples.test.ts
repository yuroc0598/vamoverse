import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const seed = readFileSync(new URL('../../scripts/calendar-fixture.ts', import.meta.url), 'utf8')
const signin = readFileSync(new URL('../../ios-native/Vamoverse/SignInView.swift', import.meta.url), 'utf8')
const crew = readFileSync(new URL('../../ios-native/Vamoverse/CrewScreen.swift', import.meta.url), 'utf8')
const events = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8')
const store = readFileSync(new URL('../../ios-native/Vamoverse/SessionStore.swift', import.meta.url), 'utf8')

const numbers = [...new Set([...seed.matchAll(/\+1(\d{10})/g)].map((m) => m[1]))]

describe('no seeded fixture number in user-facing placeholders', () => {
  it('derives fixture numbers from the seed', () => {
    expect(numbers.length).toBeGreaterThan(0)
  })

  it('shows only the fictional example', () => {
    expect(signin).toContain('"(555) 010-0123"')
    expect(crew).toContain('(555) 010-0123')
    expect(events).toContain('(555) 010-0123')
  })

  it('clears the retained phone on explicit sign-out', () => {
    expect(store).toContain('retainedPhone = nil')
    expect(store).not.toContain('retainedPhone = (signedOutPhone')
  })

  it('renders no fixture number in the three copy sources', () => {
    const shown = signin + crew + events
    for (const n of numbers) {
      const display = `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`
      expect(shown).not.toContain(display)
      expect(shown).not.toContain(n)
    }
  })
})
