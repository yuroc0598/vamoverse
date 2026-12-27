import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const DIR = 'ios-native/Vamoverse'
const source = (name: string) => readFileSync(`${DIR}/${name}`, 'utf8')
const PAYING = /\b(AcceptPaySheet|SeriesAcceptSheet|OfferTakeSheet|EventSignUpSheet)\(/

function block(text: string, open: number): string {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1)
  }
  return text.slice(open)
}

describe('the payment page opens when the sheet that asked for it is gone', () => {
  it('every sheet that pays waits for its own end', () => {
    const early: string[] = []
    let seen = 0
    for (const name of readdirSync(DIR).filter((file) => file.endsWith('.swift'))) {
      const text = source(name)
      for (const found of text.matchAll(/\.sheet\((?:isPresented|item): \$\w+(, onDismiss:)?/g)) {
        const rest = text.slice(found.index)
        const content = found[1] && rest.includes('}) {') && !/^[^\n]*onDismiss: \w+\) \{/.test(rest) ? block(rest, rest.indexOf('}) {') + 3) : block(rest, rest.indexOf(') {') + 2)
        if (!PAYING.test(content)) continue
        seen++
        if (!found[1] || /HostedPage/.test(content)) early.push(`${name}: ${content.match(PAYING)![1]}`)
      }
    }
    expect(early).toEqual([])
    expect(seen).toBe(8)
  })

  it('a freed spot keeps its answer until the sheet is closed, and only for the payment page', () => {
    const wait = source('WaitPlaceSection.swift')
    expect(wait).toContain('onTake: { result in if result.needsCheckout { taken = result } else { onTake?(result) } },')
    expect(wait).toMatch(/onDismiss: \{\s+guard let result = taken else \{ return \}\s+taken = nil\s+onTake\?\(result\)/)
  })
})
