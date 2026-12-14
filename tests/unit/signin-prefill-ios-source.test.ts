import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signin = readFileSync('ios-native/Vamoverse/SignInView.swift', 'utf8')
const store = readFileSync('ios-native/Vamoverse/SessionStore.swift', 'utf8')
const flow = readFileSync('ios-native/VamoKit/Sources/VamoKit/SignInFlow.swift', 'utf8')

describe('sign-in phone prefill (known number as value)', () => {
  it('sign-out clears the retained phone (bank-P)', () => {
    const out = store.slice(store.indexOf('func signOut()'), store.indexOf('func signOut()') + 600)
    expect(out).toContain('retainedPhone = nil')
    expect(out).not.toContain('signedOutPhone')
  })

  it('the phone step opens with the retained number and syncs later arrivals', () => {
    expect(signin).toContain('SignInPage(phone: session.retainedPhone')
    expect(signin).toContain('if flow.phone.isEmpty, !phone.isEmpty { flow.setPhone(phone) }')
  })

  it('Send code enables exactly when a phone value is present', () => {
    expect(flow).toContain('busy == nil && !trimmedPhone.isEmpty')
  })
})
