import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 6.6 event-details flag scaffold + invite search + waitlist row (temp cluster).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('event details flag + invite search + waitlist (6.6 temp)', () => {
  it('exposes a build-gated flag that is off without the define', () => {
    const flag = kit('EventDetailsFlag.swift')
    expect(flag).toContain('#if VAMO_EVENT_DETAILS')
    expect(flag).toContain('public static var enabled: Bool')
    const debug = readFileSync('ios-native/Config/Debug.xcconfig', 'utf8')
    expect(debug).toContain('VAMO_EVENT_DETAILS')
  })

  it('renders the mock search box, suggestions, phone row and empty copy', () => {
    const view = app('EventInviteSearch.swift')
    expect(view).toContain('TextField("Invite by name or phone number", text: $query)')
    expect(view).toContain('.accessibilityLabel("Invite players")')
    expect(view).toContain('.accessibilityIdentifier("event.invite.search")')
    expect(view).toContain('EventInviteFilter.suggestions(clients: clients, query: query, excludedIds: excludedIds, audience: audience)')
    expect(view).toContain('Text("Text an invite to \\(query.trimmingCharacters(in: .whitespacesAndNewlines))")')
    expect(view).toContain('Text("They get a link to join \\(eventTitle).")')
    expect(view).toContain('.accessibilityIdentifier("event.invite.phone")')
    expect(view).toContain('Text("No one by that name. Enter a phone number to text an invite.")')
    expect(view).toContain('.accessibilityIdentifier("event.invite.\\(client.playerId)")')
    expect(view).toContain('await onInvite(client)')
    expect(view).toContain('await onInvitePhone(')
    const filter = kit('EventInviteFilter.swift')
    expect(filter).toContain('func suggestions(')
    expect(filter).toContain('excludedIds.contains(client.playerId)')
    expect(filter).toContain('func isPhoneQuery(')
    expect(filter).toContain('.filter(\\.isWholeNumber).count >= 7')
    expect(filter).toContain('"Parent \\(client.contactName)"')
  })

  it('renders the waitlist row after the players with status and a More button', () => {
    const view = app('EventInviteSearch.swift')
    expect(view).toContain('struct EventWaitlistRow: View')
    expect(view).toContain('Text("Waitlist")')
    expect(view).toContain('Text("Parent \\(parentName)")')
    expect(view).toContain('.accessibilityLabel("More for \\(entry.playerName)")')
    expect(view).toContain('.accessibilityIdentifier("event.waitlist.\\(entry.bookingId).more")')
    expect(view).toContain('onMore()')
  })
})
