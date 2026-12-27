import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { billPlayersText, openClaimLabel } from '@/lib/order-status-label'

describe('one amount per bill (121)', () => {
  it('names both children only when the bill covers both', () => {
    expect(billPlayersText('Noah and Leo')).toBe('Noah and Leo')
    expect(billPlayersText('Noah, Leo')).toBe('Noah, Leo')
    expect(billPlayersText('Leo')).toBeNull()
    expect(billPlayersText(null)).toBeNull()
  })
})

describe('what was reported (194)', () => {
  const sent = { side: 'pay', state: 'sent', held: false, label: 'You paid $60 · waiting for Alex' } as const

  it('is the server’s sentence for the whole payment, or nothing', () => {
    expect(openClaimLabel(sent)).toBe('You paid $60 · waiting for Alex')
    expect(openClaimLabel({ ...sent, state: 'due' })).toBeNull()
    expect(openClaimLabel({ ...sent, held: true })).toBeNull()
    expect(openClaimLabel(null)).toBeNull()
  })

  it('stands in the green box, never one booking’s price', () => {
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    const box = page.slice(page.indexOf('paidBookedLine(kidNames'), page.indexOf('Payment received. Confirming your spot'))
    expect(box).toContain('<p className="mt-1">{claimLabel}</p>')
    expect(box).not.toContain('You paid')
  })
})
