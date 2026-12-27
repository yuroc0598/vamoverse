import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
describe('chat date banner shows the date box with no All dates button', () => {
  it('Conversation.Thread decodes the series offeringId and event eventId', () => {
    expect(models).toContain('offeringId = (try? c.decodeIfPresent(String.self, forKey: .offeringId)) ?? nil')
    expect(models).toContain('eventId = (try? c.decodeIfPresent(String.self, forKey: .eventId)) ?? nil')
  })
  it('date chat shows the date box note and the general chat shows its box', () => {
    expect(inbox).toContain('Text(ClassChats.dateBoxNote)')
    expect(inbox).toContain('Text(ClassChats.generalBoxNote)')
    expect(inbox).toContain('ClassChats.generalName')
  })
  it('banner no longer routes to the series or event page', () => {
    const banner = inbox.slice(inbox.indexOf('private func dateBanner'), inbox.indexOf('private func generalBanner'))
    expect(banner).not.toContain('navigator.open')
    expect(banner).not.toContain('ThreadDateCopy.allDates')
  })
})
