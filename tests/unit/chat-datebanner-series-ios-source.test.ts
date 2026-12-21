import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
describe('chat date banner routes All dates to the series dates', () => {
  it('Conversation.Thread decodes the series offeringId and event eventId', () => {
    expect(models).toContain('offeringId = (try? c.decodeIfPresent(String.self, forKey: .offeringId)) ?? nil')
    expect(models).toContain('eventId = (try? c.decodeIfPresent(String.self, forKey: .eventId)) ?? nil')
  })
  it('banner opens the series screen instead of popping to chat root', () => {
    expect(inbox).toContain('navigator.open(.series(id: offeringId)')
  })
  it('banner routes event threads with no offering to the event page', () => {
    expect(inbox).toContain('navigator.open(.event(id: eventId)')
  })
})
