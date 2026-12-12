import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 257e — coach lesson page invite state (structured invitees).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('invite state on the coach lesson page (257e)', () => {
  it('shows the composed banner, plain Players heading, no Mark paid, and Cancel invite', () => {
    const screen = app('ManageSessionScreen.swift')
    expect(screen).toContain('if s.invitePending, let banner = s.invitees?.first?.banner')
    expect(screen).toContain('.accessibilityIdentifier("manage.inviteBanner")')
    expect(screen).toContain('if s.invitePending {')
    expect(screen).toContain('hidePayActions: s.invitePending')
    expect(screen).toContain('can?.markPaid == true && !hidePayActions')
    expect(screen).toContain('.accessibilityIdentifier("manage.cancelInvite")')
    expect(screen).toContain('cancelInviteTitle')
    expect(screen).toContain('cancelInviteMessage')
    expect(screen).toContain('Button("Cancel invite", role: .destructive)')
    expect(screen).toContain('.bookingsCancel, CancelBookingInput(bookingId: bookingId)')
    expect(screen).toContain('.clientsRemoveInvite, InviteIdInput(inviteId: inviteId)')
    expect(screen).toContain('toasts.success("Invite cancelled.")')
    expect(screen).toContain('navigator.pop(showing: .calendar')
    const invite = kit('SessionInviteState.swift')
    expect(invite).toContain('public let bookingId: String?')
    expect(invite).toContain('public let kid: String?')
    expect(invite).toContain('public let phone: String?')
    expect(invite).toContain('Invite texted to')
    expect(invite).toContain('Waiting for an answer.')
  })

  it('tags the calendar row Waiting for the invitee', () => {
    const row = app('CalendarAgendaViews.swift')
    expect(row).toContain('if let waiting = item.waitingTag')
    expect(row).toContain('.accessibilityIdentifier("calendar.agenda.waiting.\\(item.id)")')
    const agenda = kit('CalendarAgenda.swift')
    expect(agenda).toContain('public let invitees: [SessionInvitee]?')
    expect(agenda).toContain('"Waiting for \\(phone)"')
    expect(agenda).toContain('"Waiting for \\(name)"')
  })
})
