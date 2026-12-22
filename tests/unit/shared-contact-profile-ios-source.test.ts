import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screens = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('a shared contact card opens the allowed profile (Build 87 #7)', () => {
  it('gates the View-page link on the server allow-signal and resolves provider and coached-player targets', () => {
    expect(screens).toContain('private func contactPageLink(_ contact: SharedContact, isProvider: Bool) -> AppLink?')
    expect(screens).toContain('guard contact.viewHref != nil else { return nil }')
    expect(screens).toContain('if let slug = contact.slug { return .provider(slug: slug) }')
    expect(screens).toContain('guard isProvider, let playerId = contact.playerId else { return nil }')
    expect(screens).toContain('return .student(id: playerId)')
  })

  it('wires the chat card through the gate instead of slug-only', () => {
    expect(screens).toContain('onViewPage: contactPageLink(contact, isProvider: session.account?.isProvider ?? false).map { link in { navigator.open(link, isProvider: false) } }')
    expect(screens).not.toContain('onViewPage: contact.slug.map')
  })

  it('makes the whole card the tap target with no link when the profile is not allowed', () => {
    const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
    expect(tray).toContain('Button(action: view) { content }')
    expect(tray).toContain('.accessibilityLabel("View page")')
    expect(tray).toContain('"View page ›"')
    expect(screens).toContain('guard isProvider, let playerId = contact.playerId else { return nil }')
  })
})
