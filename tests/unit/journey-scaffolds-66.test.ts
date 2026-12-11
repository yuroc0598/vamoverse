import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')
const flows = readFileSync('scripts/e2e-ios/native-flows.ts', 'utf8')
const details = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
const menu = readFileSync('ios-native/Vamoverse/EventPlayerMenuSheet.swift', 'utf8')

const registered = [
  'test85_CoachSeesEventDetailsPage',
  'test86_EventPlayerMenuPerStatus',
  'test89_EventInviteSearchRenders',
  'test90_EventWaitlistRowAndNameTap',
  'test90b_EventWaitlistRenders',
  'test91_ConnectorSettingsToAllow',
  'test92_ConnectorEmptyStateListsAllAgentsOnce',
]
const blocked = [
  'test87_EventPlayerRemoveConfirm',
  'test88_EventPlayerMarkPaidAndRemind',
  'test89b_EventInviteActions',
  'testE2_CoachOpensEventDetailsFromChat',
]

describe('6.6 journey scaffolds (E + C)', () => {
  it('registers every runnable scaffold with a matching test func and env', () => {
    for (const t of registered) {
      expect(flows).toContain(`test: 'Journeys/${t}'`)
      expect(journeys).toContain(`func ${t}()`)
    }
    for (const v of ['VAMO_EVENT_SESSION', 'VAMO_EVENT_TITLE', 'VAMO_EVENT_SEARCH', 'VAMO_EVENT_WAITLIST']) {
      expect(flows).toContain(v)
    }
    expect(journeys).toContain('env("VAMO_EVENT_SESSION")')
  })

  it('keeps BE1-blocked action tests written but unregistered', () => {
    for (const t of blocked) {
      expect(journeys).toContain(`func ${t}()`)
      expect(flows).not.toContain(`Journeys/${t}`)
    }
  })

  it('wires the menu sheet with all callbacks and drops the stub', () => {
    expect(details).not.toContain('Player actions arrive with')
    expect(details).toContain('EventPlayerMenuSheet(entry: entry, eventTitle: data.view.title, eventFree:')
    for (const cb of ['onRemind:', 'onMarkPaid:', 'onRemove:', 'onCancelInvite:', 'onChanged:']) {
      expect(details).toContain(cb)
    }
    expect(menu).toContain('event.menu.remind')
    expect(menu).toContain('event.menu.markpaid')
    expect(menu).toContain('event.menu.cancelinvite')
    expect(menu).toContain('event.menu.remove')
  })

  it('covers the connector render path with existing identifiers', () => {
    for (const id of ['settings.connectAgents', 'connect.add.other', 'connect.next', 'connect.copyAddress', 'connect.signingIn', 'connect.allow', 'connect.cancel', 'connect.empty', 'connect.add.claude', 'connect.add.chatgpt']) {
      expect(journeys).toContain(`"${id}"`)
    }
  })
})
