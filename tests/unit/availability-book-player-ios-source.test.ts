import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/AvailabilityBook.swift', 'utf8')
const price = screen.slice(screen.indexOf('private func price(for player:'), screen.indexOf('private func clearPriced()'))

describe('book screen prices the picked junior (#64)', () => {
  it('matches the same time by start, end and court', () => {
    expect(models).toContain('public static func sameSlot(as slot: OpenAvailability.Slot, in open: OpenAvailability) -> OpenAvailability.Slot?')
    expect(models).toContain('$0.startsAt == slot.startsAt && $0.endsAt == slot.endsAt && $0.courtId == slot.courtId')
  })
  it('asks the picked day for the picked player and takes the same time from the answer', () => {
    expect(price).toContain('forPlayerId: player')
    expect(price).toContain('days: selected.isEmpty ? AvailabilityBook.stripDays : 1')
    expect(price).toContain('AvailabilityBook.sameSlot(as: slot, in: answer)')
  })
  it('drops an older answer once a newer pick is out', () => {
    expect(price.match(/guard round == priceRound else \{ return \}/g)).toHaveLength(2)
    expect(screen.match(/priceRound \+= 1/g)).toHaveLength(2)
    expect(screen.match(/clearPriced\(\)/g)).toHaveLength(3)
  })
  it('only prices a junior, never himself, hitting, invite or visitor', () => {
    expect(screen).toContain('picked.isJunior, picked.id != session.account?.playerId')
    expect(screen).toContain('role != "hitting"')
    expect(screen).toContain('if playerId == pickedJunior?.id {')
    expect(screen).toContain('Task { await price(for: player.id, like: slot) }')
  })
  it('prices, quotes and books the picked time and blocks Next and Book until it lands', () => {
    expect(screen).toContain('let priced = pickedJunior == nil ? slot : (pricedSlot ?? slot)')
    expect(screen).toContain('book(priced)')
    expect(screen).toContain('.task(id: priced.slotToken)')
    expect(screen).toContain('await loadQuote(priced)')
    expect(screen.match(/Text\(priced\.priceText\)/g)).toHaveLength(2)
    expect(screen).toContain('pricedLoading || (pickedJunior != nil && pricedSlot == nil)')
  })
  it('keeps the pick on failure with Try again, and reports a gone time as taken', () => {
    expect(price).not.toContain('playerId =')
    expect(screen).toContain('accessibilityIdentifier("book.price.retry")')
    expect(price).toContain('notice = "That time was just taken. Pick another time."')
    expect(price).toContain('confirming = nil')
  })
  it('re-prices from rows, sheet open and Next, and clears on a new time or himself', () => {
    expect(screen).toContain('.onAppear')
    expect(screen).toContain('if let junior = pickedJunior, pricedSlot == nil {')
    expect(screen.match(/Task \{ await price\(for: junior\.id, like: slot\) \}/g)).toHaveLength(3)
    expect(screen).toContain('private func choose(_ slot: OpenAvailability.Slot) {\n        clearPriced()')
  })
})
