import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const builder = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionCancelCopy.swift', 'utf8')
const tests = readFileSync('ios-native/VamoKit/Tests/VamoKitTests/SessionCancelCopyTests.swift', 'utf8')

describe('coach cancel copy builder (build #11, mock cancelDayDlg)', () => {
  it('builds the group session title and confirm', () => {
    expect(builder).toContain('"Cancel \\(input.lessons.first?.title ?? "") on \\(input.dateShort)?"')
    expect(builder).toContain('input.isDay ? "Cancel day" : "Cancel"')
  })

  it('builds the cancel-day title', () => {
    expect(builder).toContain('"Cancel everything on \\(input.dateShort)?"')
  })

  it('groups refunds by payment method with the mock wording', () => {
    expect(builder).toContain('paid by card \\(input.cardCount == 1 ? "gets" : "get") a full refund.')
    expect(builder).toContain('paid by Venmo or Zelle: You’ll need to send the refund yourself.')
    expect(builder).toContain('hadn’t paid yet, so there’s nothing to refund.')
  })

  it('inlines told names only up to three and says no-one-booked when empty', () => {
    expect(builder).toContain('input.told <= 3')
    expect(builder).toContain('"No one is booked yet."')
  })

  it('maps roster rows to mock groups: paid is card, paid_external is Venmo/Zelle, the rest unpaid', () => {
    expect(builder).toContain('$0.paymentStatus == "paid"')
    expect(builder).toContain('$0.paymentStatus == "paid_external"')
  })

  it('pins the three mock cases with their exact strings', () => {
    for (const s of [
      'Cancel 3.5 Doubles Clinic on Wed, Dec 9?',
      '3.5 Doubles Clinic at 6 PM. 6 players will be told. 4 paid by card get a full refund. 1 paid by Venmo or Zelle: You’ll need to send the refund yourself. Omar hadn’t paid yet, so there’s nothing to refund.',
      'Cancel Private lesson on Mon, Dec 7?',
      'Private lesson at 5 PM. 1 player will be told: Maya. 1 paid by card gets a full refund.',
      'Cancel everything on Mon, Dec 7?',
      'Private lesson at 5 PM and 3.5 Doubles Clinic at 6 PM. 8 players will be told. 6 paid by card get a full refund. 2 paid by Venmo or Zelle: You’ll need to send the refund yourself.',
    ]) expect(tests).toContain(s)
  })

  it('carries no reason field', () => {
    expect(builder.toLowerCase()).not.toContain('reason')
  })
})
