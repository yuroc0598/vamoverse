import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const copy = readFileSync('ios-native/VamoKit/Sources/VamoKit/BookingChange.swift', 'utf8')
const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('decline-change dialog (gaps 1+2, mock Decline change?)', () => {
  it('builds the child/slot/court/previously/consequence detail line', () => {
    expect(copy).toContain('public static func declineDetail(child:')
    expect(copy).toContain('If you decline, the \\(SessionCancelCopy.playerWhat(kind: kind)) is cancelled and \\(coach) is told.')
  })

  it('routes the BookingScreen dialog through Decline-change copy with the detail message', () => {
    expect(booking).toContain('BookingChangeCopy.declineTitle')
    expect(booking).toContain('actionLabel: BookingChangeCopy.decline')
    expect(booking).toContain('message: declineDialogMessage')
    expect(booking).toContain('BookingChangeCopy.declineDetail(child:')
  })

  it('prepares the Inbox dialog with the same detail message (fallback: generic)', () => {
    expect(inbox).toContain('await prepareChangeDecline()')
    expect(inbox).toContain('message: changeDeclineMessage ?? BookingChangeCopy.declineMessage,')
  })

  it('opens the correct 1:1 after a confirmed booking (gap 4)', () => {
    expect(booking).toContain('await reload()\n            await openCoachChat()')
    expect(booking).toContain('private func openCoachChat() async { await message(detail.session.providerId) }')
  })
})
