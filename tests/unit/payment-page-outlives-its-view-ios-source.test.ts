import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const DIR = 'ios-native/Vamoverse'
const files = new Map(readdirSync(DIR, { recursive: true }).map(String).filter((name) => name.endsWith('.swift')).map((name) => [name, readFileSync(`${DIR}/${name}`, 'utf8')]))
const parts = files.get('Components.swift')!
const runner = files.get('CheckoutRunner.swift')!

function modifier(name: string): string {
  const from = parts.indexOf(`private struct ${name}: ViewModifier {`)
  return parts.slice(from, parts.indexOf('\n}\n', from))
}

describe('a payment page outlives the view that opened it', () => {
  it('runs in the shared runner, never in a task of the view', () => {
    for (const name of ['CheckoutSession', 'BookingCheckoutSession']) {
      expect(modifier(name), name).toContain('navigator.checkouts.')
      expect(modifier(name), name).not.toMatch(/\.task\b/)
    }
    expect(runner).toMatch(/plain\[id\] = Task \{ @MainActor/)
    expect(runner).toContain('guard opened.insert(page.id).inserted else { return }')
  })

  it('is asked for only through the two shared ways, and what is on the screen reads again after it', () => {
    const own = [...files].filter(([name, text]) => name !== 'Components.swift' && text.includes('.authenticate(using: ') && /checkoutUrl/.test(text.slice(Math.max(0, text.indexOf('.authenticate(using: ') - 400), text.indexOf('.authenticate(using: ')))).map(([name]) => name)
    expect(own).toEqual([])
    expect(modifier('CheckoutSession')).toContain('sessionStore.dataChanged()')
    expect(modifier('BookingCheckoutSession')).toContain('sessionStore.dataChanged()')
  })
})
