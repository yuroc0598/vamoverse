import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const api = readFileSync('ios-native/VamoKit/Sources/VamoKit/APIClient.swift', 'utf8')
const store = readFileSync('ios-native/Vamoverse/SessionStore.swift', 'utf8')

describe('dev sign-in-as routes phone-like values to {phone}', () => {
  it('APIClient posts {phone} for phone contacts', () => {
    expect(api).toContain('public func devSignInPhone(phone:')
    expect(api).toContain('let phone: String; let verify: Bool?; let ttlSeconds: Int?')
  })

  it('SessionStore picks {email} vs {phone} on the @ sign', () => {
    expect(store).toContain('if contact.contains("@")')
    expect(store).toContain('api.devSignInPhone(phone: contact')
    expect(store).toContain('api.devSignIn(email: contact')
  })
})
