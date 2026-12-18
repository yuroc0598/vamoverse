import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8') + readFileSync('ios-native/VamoKit/Sources/VamoKit/BookingMove.swift', 'utf8') + readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActions.swift', 'utf8')

describe('coach-moved banner with OK / Can\'t go (256.2)', () => {
  it('the detail decodes the server move ask', () => {
    expect(kit).toContain('public let moveAsk: MoveAsk?')
    expect(kit).toContain('public struct MoveAsk: Decodable, Sendable, Equatable')
  })
  it('OK answers through bookings.moveAnswer with the booking id', () => {
    expect(kit).toContain('public static var bookingsMoveAnswer: Self { .init("bookings.moveAnswer") }')
    expect(screen).toContain('guard let result: UpdateAnswerResult = await perform(session, toasts,')
    expect(screen).toContain('MoveAnswerInput(bookingId: booking.id, token: token)')
    expect(screen).toContain('.accessibilityIdentifier("booking.moveOk")')
  })
  it('the banner shows the server text with OK and Can\'t-go into the cancel flow', () => {
    expect(screen).toContain('if let ask = detail.moveAsk')
    expect(screen).toContain('MoveAskCard(ask: ask, kind: detail.session.kind, sentence: cancelSentence, confirmMoveCant: $confirmMoveCant, onAnswer: { await answerMove() }, onCancel: { await cancel() })')
    expect(screen).toContain('.accessibilityIdentifier("booking.moveAsk")')
    expect(screen).toContain('.accessibilityIdentifier("booking.moveCant")')
    expect(screen).toContain('Button { confirmMoveCant = true } label: { Text(ask.cantLabel)')
    expect(screen).toContain('.modifier(MoveCancelDialog(presented: $confirmMoveCant, kind: kind, sentence: sentence, onConfirm: onCancel))')
    expect(screen).toContain('.confirmationDialog(SessionCancelCopy.playerTitle(kind: kind), isPresented: $presented')
    expect(screen).toContain('Button(SessionCancelCopy.playerConfirm(kind: kind), role: .destructive) { Task { await onConfirm() } }')
    expect(screen).toContain('Button("Back", role: .cancel) {}')
  })
})
