import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const sheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')

describe('tournament invites on the iPhone (last app)', () => {
  it('sends tournaments to sendInvites with the event id, camps stay on inviteToEvent', () => {
    expect(sheet).toContain('if detail.event.kind != "camp" {')
    expect(sheet).toContain('await sendEventInvites(row: row, players: players, eventId: eventId)')
    expect(sheet).toContain('.sendInvites, SendInvitesInput(playerIds: players.map(\\.id), eventId: eventId)')
    expect(sheet).toContain('.inviteToEvent, EventInviteToOptionInput(eventId: eventId, optionId: optionId, playerId:')
  })

  it('shows a skipped reason and stays, closes with Invite sent when all go out', () => {
    const start = sheet.indexOf('private func sendEventInvites(')
    const body = sheet.slice(start, sheet.indexOf('private func sendEvent(', start))
    expect(body).toContain('if !skipped.isEmpty {')
    expect(body).toContain('toasts.warn(skipped.joined(separator: "; "), seconds: 6)')
    expect(body).toContain('guard (result.sent ?? 0) > 0 else { return }')
    expect(body).toContain('toasts.success("Invite sent.")')
  })
})
