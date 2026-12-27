import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = join(__dirname, '..', '..', 'src')
const DIRS = ['app', 'components', 'lib', 'server']
const SKIP_FILES = new Set([
  'app/(app)/money/how-i-get-paid/card/page.tsx',
  'lib/card-payouts.ts',
  'server/modules/notifications/phone-change-notices.ts',
  'server/modules/payments/core.ts',
  'server/modules/payments/processor.ts',
  'server/modules/payments/stripe.ts',
  'server/modules/payments/simulator.ts',
])
const LINE_ALLOW = /bank|phone|paidToAccount/i
const FORBIDDEN: RegExp[] = [/last4/i, /cardBrand/i, /card_brand/i, /cardLast4/i, /card_last4/i, /••••/, /card\.brand/i, /brand\?\?\s*'Card'/, /brand\.slice/i, /brand\[0\]/i]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return path.endsWith('.ts') || path.endsWith('.tsx') ? [path] : []
  })
}


vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement('a', { href, ...rest }, children) }))

import { YouPay } from '@/app/(app)/money/you-pay'

const ROOTS = ['src/app/(app)', 'src/app/(public)']
const CARD_LAST4_OK = ['src/app/(app)/money/how-i-get-paid/card/page.tsx']

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return tsxFiles(path)
    return path.endsWith('.tsx') ? [path] : []
  })
}

describe('card ruling: no brand or digits of a card in pages, components, or texts', () => {
  it('finds no card brand, last4, or masked digits outside the bank account and processor plumbing', () => {
    const hits: string[] = []
    for (const dir of DIRS) {
      for (const path of files(join(ROOT, dir))) {
        if (path.endsWith('.gen.ts')) continue
        const rel = relative(ROOT, path)
        if (SKIP_FILES.has(rel)) continue
        const lines = readFileSync(path, 'utf8').split('\n')
        lines.forEach((line, i) => {
          if (LINE_ALLOW.test(line)) return
          const bad = FORBIDDEN.find((re) => re.test(line))
          if (bad) hits.push(`${rel}:${i + 1} matches ${bad} :: ${line.trim().slice(0, 100)}`)
        })
      }
    }
    expect(hits).toEqual([])
  })
})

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
