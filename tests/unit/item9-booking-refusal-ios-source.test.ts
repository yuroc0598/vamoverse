import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const packpay = readFileSync('ios-native/VamoKit/Sources/VamoKit/PackPay.swift', 'utf8')
const components = readFileSync('ios-native/Vamoverse/Components.swift', 'utf8')
const book = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
const detail = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const waitlist = readFileSync('ios-native/Vamoverse/ClassWaitlistSection.swift', 'utf8')

describe('item 9 booking refusal (server message first)', () => {
  it('resolves server 403 text first, mirrors its shape as fallback', () => {
    expect(packpay).toContain('public static func bookingRefusal(_ error: APIError, coach: String? = nil) -> String')
    expect(packpay).toContain('error.plainMessage')
    expect(packpay).toContain('"You can\'t book \\(coach)."')
  })

  it('perform supports a resolved error message', () => {
    expect(components).toContain('resolveError: ((APIError) -> String)? = nil')
  })

  it('booking + invite-accept (both) + join + register + admit resolve the refusal', () => {
    expect(book).toContain('PackPay.bookingRefusal(error, coach:')
    expect(detail).toContain('resolveError: { PackPay.bookingRefusal($0, coach: coach) }')
    expect(inbox).toContain('if error.reason == "method_required"')
    expect(inbox).toContain('navigator.open(.booking(id: bookingId, token: nil)')
    expect(inbox).toContain('toasts.warn(PackPay.bookingRefusal(error), seconds: 6)')
    expect(provider).toContain('resolveError: { PackPay.bookingRefusal($0) }')
    expect(provider).not.toContain('bookingRefusal($0, coach: first)')
    expect(signup).toContain('PackPay.bookingRefusal(error, coach: hostFirst)')
    const admit = waitlist.slice(waitlist.indexOf('private func admit('), waitlist.indexOf('private func removeFromWaitlist('))
    expect(admit).toContain('if error.reason == "class_full"')
    expect(admit).toContain('toasts.warn(PackPay.bookingRefusal(error), seconds: 6)')
    expect(waitlist).toContain('resolveError: { PackPay.bookingRefusal($0) }')
  })

  it('Buy speaks the refusal instead of a silent disable', () => {
    expect(provider).toContain('if pairBlocked { toasts.warn(PackPay.bookingRefusal(')
    // only the Message button keeps the silent disable; Buy must not
    expect(provider.match(/\\.disabled\(busy \||\| pairBlocked\)/g)?.length ?? 0).toBe(1)
  })
})
