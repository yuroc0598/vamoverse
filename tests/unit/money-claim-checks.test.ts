import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { MoneyClaimChecks } from '@/app/(app)/money/money-claim-checks'
import summary from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.summary.coach.claim-check.json'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

it('renders only the positive answer for a legacy-only claim check, separate from ledger rows', () => {
  const checks = summary.data.claimChecks
  const html = renderToStaticMarkup(createElement(MoneyClaimChecks, { checks, reload: vi.fn(async () => {}) }))
  expect(html).toContain('id="claim-checks"')
  expect(html).toContain(checks.rows[0].yesLabel)
  expect(html).not.toContain(checks.rows[0].noLabel)
  expect(html.match(/<button\b/g)).toHaveLength(checks.rows.length)
  expect(renderToStaticMarkup(createElement(MoneyClaimChecks, { checks: null }))).toBe('')
})

it('does not mount individual answers for a shared-order claim check', () => {
  const checks = summary.data.claimChecks
  const shared = { ...checks, rows: checks.rows.map((r) => ({ ...r, sharedOrder: true })) }
  expect(renderToStaticMarkup(createElement(MoneyClaimChecks, { checks: shared }))).toBe('')
})
