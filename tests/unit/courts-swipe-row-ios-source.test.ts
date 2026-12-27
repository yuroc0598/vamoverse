import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const swipe = readFileSync('ios-native/Vamoverse/CourtSwipeRow.swift', 'utf8')

describe('item 7 swipe row v4 (rest-hidden, open-exact, no tap-through)', () => {
  it('remove parks behind the row, content full-bleed opaque on top', () => {
    expect(swipe).toContain('ZStack(alignment: .trailing)')
    expect(swipe).toContain('.offset(x: min(0, max(-88, shown)))')
    expect(swipe).toContain('.clipped()')
    expect(swipe).toContain('.background(EP.white)')
    expect(swipe).toContain('.lineLimit(1)')
  })
  it('remove hidden from AX at rest, exposed only when open', () => {
    expect(swipe).toContain('.accessibilityHidden(!isOpen)')
    expect(swipe).toContain('accessibilityAction(named: "Remove")')
  })
  it('drag-to-close swallows the same touch tap (no rename fall-through)', () => {
    expect(swipe).toContain('dragEndedAt')
    expect(swipe).toContain('Date().timeIntervalSince(ended) < 0.75')
    expect(swipe).toContain('.highPriorityGesture(')
    expect(swipe).not.toContain('.simultaneousGesture(')
  })
  it('rows stay >=44pt and dialog copy is exact', () => {
    expect(swipe).toContain('.frame(minHeight: 44)')
    expect(swipe).toContain('actionLabel: "Remove"')
    expect(swipe).toContain('backLabel: "Keep"')
    expect(swipe).toContain('.confirmCardCover(isPresented: $showRemoveConfirm)')
    expect(swipe).toContain('It comes off Where I teach on my page. I can add it again later.')
  })
})
