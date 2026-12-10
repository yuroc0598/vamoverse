import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/InvitationsScreen.swift', 'utf8')

describe('Invitations 169/170/171', () => {
  it('keeps Accept and Decline on one fixed line (169)', () => {
    expect(screen).toContain('.chatRequestButton(primary: true).frame(minWidth: 78)')
    expect(screen).toContain('.chatRequestButton(primary: false).frame(minWidth: 81)')
    expect(screen).toContain('HStack(spacing: 24)')
    expect(screen).toContain('Text(RequestsCopy.accept).lineLimit(1)')
    expect(screen).toContain('Text(RequestsCopy.decline).lineLimit(1)')
    expect(screen.match(/\.fixedSize\(horizontal: true, vertical: false\)/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('uses the custom dark-text Delete instead of native swipe actions (170)', () => {
    expect(screen).not.toContain('.swipeActions(')
    expect(screen).toContain('private enum InvitationDeleteMetrics')
    expect(screen).toContain('.frame(width: InvitationDeleteMetrics.width, height: InvitationDeleteMetrics.height)')
    expect(screen).toContain('.foregroundStyle(EP.ink)')
    expect(screen).toContain('.padding(.trailing, InvitationDeleteMetrics.margin)')
    expect(screen).toContain('.listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))')
    expect(screen).toContain('.padding(.leading, 17).padding(.trailing, 18)')
  })

  it('keeps the empty-state subtitle ink (171)', () => {
    expect(screen).toContain('Text(InvitationsCopy.emptyHint)')
    expect(screen).not.toMatch(/emptyHint\)[\s\S]{0,120}\.foregroundStyle\(SagePaint\.secondaryText\)/)
  })
})
