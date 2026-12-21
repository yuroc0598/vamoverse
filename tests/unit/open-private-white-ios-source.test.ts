import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')
const coach = readFileSync('src/server/modules/calendar/coach.ts', 'utf8')

describe('open private cells take the white available style while booked cells keep their fill (UX-2 #20)', () => {
  it('keys the style off private kind, never all open', () => {
    expect(grid).toContain('private var openPrivate: Bool')
    expect(grid).toContain('return item?.open == true && item?.offeringKind == "private"')
  })

  it('transports the offering kind as optional on private-open items only', () => {
    expect(coach).toContain('offeringKind?: OfferingKind | null')
    expect(coach).toContain("...(open && s.kind === 'private' ? { offeringKind: s.kind } : {})")
  })

  it('paints private-open cells white with the available dashed border and no booked strip', () => {
    expect(grid).toContain('.background((isAvailable || openPrivate) ? EP.white : fill, in: shape)')
    expect(grid).toContain('if isAvailable || openPrivate {')
    expect(grid).toContain('if !isAvailable && !openPrivate {')
  })

  it('leaves the booked control path on the type fill', () => {
    expect(grid).toContain('KindStyle.typeFillMixed')
    expect(grid).toContain('!item.open')
  })
})
