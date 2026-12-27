import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const sheet = readFileSync('src/components/how-to-pay.tsx', 'utf8')

describe('card first', () => {
  it('renders the card block first and shows every way', () => {
    expect(sheet).toContain('cardFirst = false')
    expect(sheet).toContain('{cardFirst && otherWays}')
    expect(sheet).toContain('h.method && !others && !cardFirst')
    expect(sheet).toContain('{!cardFirst && (!h.method || others) && otherWays}')
  })
})
