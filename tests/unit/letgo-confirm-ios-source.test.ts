import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const copy = kit('LetGoCopy.swift')
const ledger = read('MoneyRowActions.swift')

describe('Held-spot release confirm (77-7)', () => {
  it('uses the verbatim sheet copy, both amount variants', () => {
    expect(copy).toContain('public static let title = "Let go of this spot?"')
    expect(copy).toContain('public static let confirm = "Let go"')
    expect(copy).toContain('public static let keep = "Keep spot"')
    expect(copy).toContain("goes back to others.")
    expect(copy).toContain("Nothing has been charged, so you won't pay anything.")
    expect(copy).toContain('Nothing has been charged for the')
    expect(copy).toContain("hold, so you won't pay anything.")
  })

  it('routes ledger Let-go through one dialog, never straight to run', () => {
    expect(ledger).toContain('confirmingLetGo = action')
    expect(ledger).toContain('.confirmCardCover(isPresented: Binding { confirmingLetGo != nil }')
    expect(ledger).toContain('actionLabel: LetGoCopy.confirm')
    expect(ledger).toContain('backLabel: LetGoCopy.keep')
    expect(ledger).toContain('LetGoCopy.message(player: letGoPlayer, camp: letGoCamp')
    expect(ledger).not.toContain('.confirmationDialog(LetGoCopy.title,')
  })

  it('shows the held amount only when one exists, as an absolute value', () => {
    expect(ledger).toContain('amount > 0 ? VamoFormat.money(amount) : nil')
  })
})
