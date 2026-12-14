import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const views = readFileSync(new URL('../../ios-native/Vamoverse/CalendarAgendaViews.swift', import.meta.url), 'utf8')
const agenda = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/CalendarAgenda.swift', import.meta.url), 'utf8')
const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8')

describe('family camp rows never reach provider-only commands', () => {
  it('E3 override requires the provider audience', () => {
    expect(views).toContain('if session.account?.isProvider == true, capabilities.enabled(.eventDetails), item.link.eventId != nil,')
  })

  it('family fall-through resolves registrationId without sessions.get', () => {
    expect(agenda).toContain('if let id = link.registrationId { return .registration(id: id, token: nil) }')
    expect(signup).toContain('.eventsRegistration')
  })

  it('neither family landing calls sessionsGet', () => {
    const famsignup = signup.slice(signup.indexOf('struct RegistrationScreen'))
    expect(famsignup).not.toContain('.sessionsGet')
  })
})
