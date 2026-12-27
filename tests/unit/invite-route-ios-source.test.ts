import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const rows = kit('ChatRows.swift')
const nav = read('Navigator.swift')
const screens = read('EventScreens.swift')
const signup = read('EventSignup.swift')

describe('Camp-invite View invite routes a parent to the event page (257)', () => {
  it('resolves /events/{id}?option={option} to the public event link, never the provider invite screen', () => {
    expect(rows).toContain('return eventLink(path: path, coachSide: coachSide)')
    expect(rows).toContain('return .event(id: parts[1], option: option, partner: nil)')
    expect(rows).toContain('if items.contains(where: { $0 == "tab" || $0.hasPrefix("tab=") }) { return nil }')
  })

  it('carries the invited option through Navigator into the signup sheet default', () => {
    expect(nav).toContain('case .event(let id, let option, let partner, _): EventScreen(eventId: id, optionId: option, partnerCode: partner)')
    expect(screens).toContain('signingUp = SignUpRequest(page: page, playerIds: invitedIds(page), optionId: optionId)')
    expect(screens).toContain('page.myRegistrations.filter { $0.status == "invited" }.compactMap(\\.playerId)')
    expect(screens).toContain('EventSignUpSheet(page: request.page, partnerCode: partnerCode, playerIds: request.playerIds, optionId: request.optionId)')
    expect(signup).toContain('if let optionId, member.options.contains(where: { $0.optionId == optionId && ($0.eligible || $0.waitlist || $0.inviteOpen) }) {')
  })
})
