import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { rosterMoneyButton } from '@/lib/roster-money'

const row = { reported: false, paid: 'not_paid', canMarkPaid: true, hasQuestion: true }

describe('the one money button in a player’s menu', () => {
  it('is Got it for a report, whether it covers everything or only a part', () => {
    expect(rosterMoneyButton({ ...row, reported: true })).toBe('gotIt')
    expect(rosterMoneyButton({ ...row, reported: true, paid: 'reported' })).toBe('gotIt')
  })

  it('is Mark paid without a report, and nothing when nothing is owed or the coach may not', () => {
    expect(rosterMoneyButton(row)).toBe('markPaid')
    expect(rosterMoneyButton({ ...row, paid: 'paid' })).toBeNull()
    expect(rosterMoneyButton({ ...row, canMarkPaid: false })).toBeNull()
    expect(rosterMoneyButton({ ...row, hasQuestion: false })).toBeNull()
  })

  it('names what it records and sends both amounts along, so an old page can’t record another one', () => {
    const menu = readFileSync('src/app/(app)/sessions/[id]/session-manage.tsx', 'utf8')
    expect(menu).toContain('Mark {first}’s {formatMoney(entry.gotItCents)} paid?')
    expect(menu.match(/seenCents: entry\.seenCents, gotItCents: entry\.gotItCents/g)).toHaveLength(2)
    const sheet = readFileSync('src/app/(app)/people/[playerId]/mark-paid-sheet.tsx', 'utf8')
    expect(sheet).toContain("replace('{amount}', formatMoney(amountCents))")
    expect(sheet).toContain('body: { method: m, seenCents }')
    const button = readFileSync('src/app/(app)/money/remind-button.tsx', 'utf8')
    expect(button).toContain('body: { method, seenCents } })')
    const crew = readFileSync('src/app/(app)/crew/[id]/page.tsx', 'utf8')
    expect(crew).toContain('r.markPaidMethods.length > 0 && <MarkPaidButton')
    expect(crew).toContain('seenCents={r.reportedText ? undefined : r.amountCents}')
  })
})
