import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/InvitationsScreen.swift', 'utf8')

describe('Invitations 169/170/171', () => {
  it('keeps Accept and Decline on one fixed line (169)', () => {
    expect(screen).toContain('.chatRequestButton(primary: true).frame(width: 78)')
    expect(screen).toContain('.chatRequestButton(primary: false).frame(width: 81)')
    expect(screen).toContain('HStack(spacing: 24)')
    expect(screen).toContain('.fixedSize(horizontal: true, vertical: false)')
  })

  it('uses the custom dark-text Delete instead of native swipe actions (170)', () => {
    expect(screen).not.toContain('.swipeActions(')
    expect(screen).toContain('private enum InvitationDeleteMetrics')
    expect(screen).toContain('.frame(width: InvitationDeleteMetrics.width, height: InvitationDeleteMetrics.height)')
    expect(screen).not.toContain('private static let deleteWidth')
    expect(screen).toContain('.foregroundStyle(EP.ink)')
    expect(screen).toContain('.padding(.trailing, InvitationDeleteMetrics.margin)')
  })

  it('keeps the empty-state subtitle ink (171)', () => {
    expect(screen).toContain('Text(InvitationsCopy.emptyHint)')
    expect(screen).not.toMatch(/emptyHint\)[\s\S]{0,120}\.foregroundStyle\(SagePaint\.secondaryText\)/)
  })
})
