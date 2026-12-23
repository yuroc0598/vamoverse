import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const offering = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')

describe('hitting form For field (270)', () => {
  it('the hitting form shows the coach-style For picker with search placeholder', () => {
    expect(offering).toContain('private var forHitting: Bool { offering == nil && form.kind == "hitting" }')
    expect(offering).toContain('PlayerPickerField(title: "For", placeholder: "Search a player"')
    expect(offering).toContain('identifier: "offering.for"')
  })
  it('picked player shows dark with a clear chip; invite-by-phone shows the invite text row', () => {
    expect(offering).toContain('chips: hittingForChips, onRemoveChip:')
    expect(offering).toContain('"Text an invite to " + PickedPlayer.formatInvitePhone(form.invitePhone)')
    expect(offering).toContain('FormField("Name for text", text: $form.inviteName')
    expect(offering).toContain('.accessibilityIdentifier("offering.forNameMissing")')
    expect(offering).toContain('toasts.success("Invite text ready for \\(PickedPlayer.formatInvitePhone(digits)).")')
  })
  it('submit sends playerId or forPhone/forName for hitting; kind switch clears For', () => {
    expect(offering).toContain('request.forPlayerId = (canPickStudent || forHitting) && !form.playerId.isEmpty ? form.playerId : nil')
    expect(offering).toContain('request.forPhone = form.invitePhone')
    expect(offering).toContain('request.forName = form.inviteName.trimmingCharacters(in: .whitespaces)')
  })
})
