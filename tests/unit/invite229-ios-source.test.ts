import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screens = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Events.swift', import.meta.url), 'utf8');

describe('co-host invitation on the iPhone (229)', () => {
  it('decodes the inviter and the powers on the card and the page', () => {
    expect(models).toContain('public let invitedBy: String?');
    expect(models).toContain('public let powersText: String?');
  })

  it('shows only the invitation while invited or waiting for approval', () => {
    expect(screens).toContain('detail.myRole == "invited" || detail.myRole == "pending_host_approval"');
    expect(screens).toContain('detail.isInvitation ? []');
    expect(screens).toContain('if invitedOnly {');
    expect(screens).toContain('if !invitedOnly {');
  })

  it('says who sent it, the event, when and where, and what a co-host can do', () => {
    expect(screens).toContain('invites you to co-host');
    expect(screens).toContain('"tent" : "trophy"');
    expect(screens).toContain('inviteWhenWhere');
    expect(screens).toContain('detail.powersText');
  })

  it('states the pending and cancelled cases in plain words', () => {
    expect(screens).toContain('has to approve before you can help run it.');
    expect(screens).toContain('cancelled this \\(Labels.shared.eventNoun(e.kind)).');
    expect(screens).toContain('NavigationLink(value: AppLink.event(id: e.id)) { Text("Public page") }');
  })

  it('opens the event for managing after Accept, and steps back after Decline', () => {
    expect(screens).toContain('navigator.open(.manageEvent(id: eventId)');
    expect(screens).toContain('navigator.pop()');
  })

  it('fits the unpaid tile on two lines with Remind beside it', () => {
    expect(screens).toContain('Text("\\(VamoFormat.money(detail.counts.owedCents))")');
    expect(screens).toContain('Text("unpaid")');
    expect(screens).toContain('"event.tile.remind"');
  })

  it('an old link says the invitation is closed, any other fault still offers to try again', () => {
    const screens = readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')
    const page = screens.slice(screens.indexOf('struct EventManageScreen: View {'), screens.indexOf('private struct EventManageData'))
    expect(page).toContain('if error.code == "not_found" { return nil }')
    expect(page).toContain('throw error')
    expect(page).toContain('Text(CohostCardFormat.closed)')
    expect(page).toContain('.navigationTitle(detail.isInvitation ? CohostCardFormat.pageTitle : detail.event.title)')
  })
})
