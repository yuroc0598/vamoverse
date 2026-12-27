import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement('a', { href, ...rest }, children) }))

import { YouPay } from '@/app/(app)/money/you-pay'

const ROOTS = ['src/app/(app)', 'src/app/(public)']
const CARD_LAST4_OK = ['src/app/(app)/money/how-i-get-paid/card/page.tsx']

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return tsxFiles(path)
    return path.endsWith('.tsx') ? [path] : []
  })
}

describe('no card details on pages', () => {
  it('shows receipts with no card section, and the empty line when there is nothing', () => {
    const empty = renderToStaticMarkup(createElement(YouPay, { data: { receipts: [] }, timeZone: 'UTC' }))
    expect(empty).toContain('No payments yet.')
    expect(empty).not.toMatch(/card on file/i)
    const full = renderToStaticMarkup(createElement(YouPay, {
      data: { receipts: [{ id: 'rc_1', link: '/money/rc_1', title: 'Private lesson', paidAt: new Date('2026-12-20T18:00:00Z'), providerName: 'Alex Rivera', how: 'Card', amountCents: 9000, amountText: '$90', refundedText: null }] }, timeZone: 'UTC',
    }))
    expect(full).toContain('Private lesson')
    expect(full).not.toMatch(/••••|last4|card on file/i)
  })

  it('keeps card digits out of every page except the payout account', () => {
    const files = ROOTS.flatMap(tsxFiles)
    expect(files.length).toBeGreaterThan(50)
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toContain('••••')
      if (!CARD_LAST4_OK.includes(file)) expect(text, file).not.toContain('last4')
    }
    for (const file of CARD_LAST4_OK) expect(readFileSync(file, 'utf8'), file).toContain('paidToAccount')
  })
})
