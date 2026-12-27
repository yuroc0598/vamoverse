import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = app('InboxScreens.swift')

describe('EPConfirmCard shared band (spec v3)', () => {
  it('is shared (not private) with a full-bleed mint title band clipped by the card radius', () => {
    expect(inbox).toContain('struct EPConfirmCard: View')
    expect(inbox).not.toContain('private struct EPConfirmCard')
    expect(inbox).toContain('.font(.system(size: 20, weight: .bold))')
    expect(inbox).toContain('.frame(maxWidth: .infinity)')
    expect(inbox).toContain('.padding(.horizontal, 20)')
    expect(inbox).toContain('.padding(.vertical, 16)')
    expect(inbox).toContain('.background(EP.headerMint)')
    expect(inbox).toContain('.background(Color.white)')
    expect(inbox).toContain('.clipShape(RoundedRectangle(cornerRadius: 14))')
  })

  it('derives dim, title, go and back identifiers from the card id', () => {
    expect(inbox).toContain('.accessibilityIdentifier("\\(cardId).dim")')
    expect(inbox).toContain('.accessibilityIdentifier("\\(cardId).title")')
    expect(inbox).toContain('actionButton(title: actionLabel, tone: actionTone, id: goId, run: onAction)')
    expect(inbox).toContain('.accessibilityIdentifier(id)')
    expect(inbox).toContain('.accessibilityIdentifier(backId)')
  })

  it('backs every banded confirm: direct, group and event sheets use it', () => {
    expect(inbox).toContain('cardId: "direct.confirm.card",')
    expect(inbox).toContain('cardId: "group.confirm.card",')
    expect(app('EventPlayerMenuSheet.swift')).toContain('EPConfirmCard(')
    expect(app('EventPlayerMenuSheet.swift')).toContain('cardId: "event.confirm.card",')
  })
})
