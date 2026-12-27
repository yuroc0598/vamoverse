import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')

describe('Student page Payments section (294)', () => {
  it('sits between History and Groups and lists each open payment with a tap into Money', () => {
    expect(screen.indexOf('Text("Payments").font(.headline)')).toBeGreaterThan(screen.indexOf('LessonHistorySection(rows: history'))
    expect(screen.indexOf('Text("Payments").font(.headline)')).toBeLessThan(screen.indexOf('StudentCard(title: "Groups")'))
    expect(screen).toContain('if let rows = student.notPaid?.rows, !rows.isEmpty {')
    expect(screen).toContain('paymentRow(row, reload: reload, playerName: student.playerName)')
    expect(screen).toContain('NavigationLink(value: AppLink.moneyPayment(id: ref, refund: false))')
    expect(screen).toContain('.accessibilityIdentifier("student.payment.\\(ref ?? row.title)")')
    expect(screen).toContain('.accessibilityIdentifier("student.payments")')
  })

  it('shows when, Not paid and amount with a per-row Mark paid below the words', () => {
    expect(screen).toContain('Text("\\(row.whenText) · \\(row.reportedText ?? "Not paid")")')
    expect(screen).toContain('Text(VamoFormat.money(row.amountCents))')
    expect(screen).toContain('if let action = rowMarkPaid(row, reload, playerName: playerName) {')
    expect(screen).toContain('RowActionBar(actions: [action], inlineLimit: 1)')
    expect(screen).toContain('RowAction.markPaid(row.markPaidConfirm')
  })

  it('says All paid with nothing open', () => {
    expect(screen).toContain('Text("All paid.")')
    expect(screen).toContain('.accessibilityIdentifier("student.payments.empty")')
  })

  it('carries no Owes total card', () => {
    expect(screen).not.toContain('student.owes')
    expect(screen).not.toContain('oweMarkPaid')
  })
})
