import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8')

describe('connector destination ships unconditionally', () => {
  it('registers the destination with no compile-flag gate', () => {
    expect(inbox).toContain('.navigationDestination(isPresented: $showConnectors) { ConnectorPage().sagePush() }')
    const at = inbox.indexOf('.navigationDestination(isPresented: $showConnectors)')
    const head = inbox.slice(Math.max(0, at - 200), at)
    expect(head).not.toContain('#if')
  })

  it('still gates the menu item on the runtime capability', () => {
    expect(inbox).toContain('ChatPlusItem.items(connector: capabilities.enabled(.connector))')
  })
})
