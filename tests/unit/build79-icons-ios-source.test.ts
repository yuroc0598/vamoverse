import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const chatList = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')
const payment = readFileSync('ios-native/Vamoverse/PaymentViews.swift', 'utf8')

describe('79 icon consistency (I5 message, I6 radio)', () => {
  it('uses one message glyph for the tab and the + menu entry', () => {
    expect(chatList).toContain('case .newMessage: "message"')
    expect(chatList).not.toContain('"bubble.left"')
  })

  it('uses checkmark.circle.fill for every single-select radio', () => {
    expect(payment).not.toContain('largecircle.fill.circle')
    expect(payment).toContain('checkmark.circle.fill')
  })

  it('uses one place pin across the chat tray panel', () => {
    const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
    expect(tray).not.toContain('mappin.circle.fill')
    expect(tray.match(/"mappin"/g)).toHaveLength(3)
  })
})

