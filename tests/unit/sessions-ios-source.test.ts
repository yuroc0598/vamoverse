import { readFileSync, existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = 'ios-native/Vamoverse/SessionsScreen.swift'
const kit = 'ios-native/VamoKit/Sources/VamoKit/AppLink.swift'
const nav = 'ios-native/Vamoverse/Navigator.swift'
const look = 'ios-native/Vamoverse/MeLook.swift'
const commands = 'ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift'
const routes = 'src/lib/app-routes.ts'

describe('sessions unified screen (81)', () => {
  it('one entry point: hub symbol, route, AppLink, navigator', () => {
    expect(existsSync(screen)).toBe(true)
    expect(readFileSync(look, 'utf8')).toContain('case "sessions": "calendar.badge.checkmark"')
    expect(readFileSync(kit, 'utf8')).toContain('case sessions')
    expect(readFileSync(kit, 'utf8')).toContain('case "sessions": return .sessions')
    expect(readFileSync(kit, 'utf8')).toContain('case .sessions: "/sessions"')
    expect(readFileSync(routes, 'utf8')).toContain("native('/sessions', 'sessions')")
    expect(readFileSync(nav, 'utf8')).toContain('case .sessions: SessionsScreen()')
  })

  it('filters All / I offer / I play; income $ glyph without amounts on rows', () => {
    const s = readFileSync(screen, 'utf8')
    expect(s).toContain('case all, offer, play')
    expect(s).toContain('"All"')
    expect(s).toContain('"I offer"')
    expect(s).toContain('"I play"')
    expect(s).toContain('row.hasIncome')
    expect(s).toContain('Text("$")')
    expect(s).not.toMatch(/priceText|amountCents|orderStatus/)
    expect(s).toContain('listBookings')
    expect(s).not.toContain('listOfferings')
    expect(s).toContain('listOfferedSessions')
    expect(s).toContain('.booking(id:')
    expect(s).toContain('.manageSession(id:')
    expect(s).toContain('LessonsPacksHost')
    expect(s).not.toContain('LessonPriceSheet')
  })

  it('mock sections: I OFFER / I PLAY / PAST in All, CURRENT / PAST filtered; one row per group', () => {
    const s = readFileSync(screen, 'utf8')
    const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionsRows.swift', 'utf8')
    expect(s).toContain('"I OFFER"')
    expect(s).toContain('"I PLAY"')
    expect(s).toContain('"PAST"')
    expect(s).toContain('"CURRENT"')
    expect(s).not.toContain('"Current"')
    expect(rows).toContain('priceFree')
    expect(rows).toContain('totalCents > 0')
    expect(s).toContain('OfferedSession')
  })

  it('one provider-only packs section under I offer with kind-correct editors', () => {
    const s = readFileSync(screen, 'utf8')
    const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')
    expect(s).toContain('LessonsPacksHost()')
    expect(s).not.toContain('LessonsPacksHost(hittingOnly:')
    expect(packs).toContain('pack.kinds == ["hitting"]')
  })
  it('provider-scoped I-offer: sessions.offered for providers only, bookings.mine stays I-play', () => {
    const s = readFileSync(screen, 'utf8')
    expect(s).toContain('listOfferedSessions')
    expect(s).toContain('guard isProvider else { return [] }')
    expect(s).toContain('error.code == "not_found"')
    expect(s).toContain('SessionsOfferedInput(scope:')
  })

  it('All mounts only nonempty sections, single empty message', () => {
    const s = readFileSync(screen, 'utf8')
    expect(s).toContain('if !data.offeredUp.isEmpty')
    expect(s).toContain('if !data.playUpcoming.isEmpty')
    expect(s).toContain("Text(\"Nothing yet.\")")
  })
  it('scope pills live outside the list in EPScreen controls', () => {
    const s = readFileSync(screen, 'utf8')
    expect(s).toContain('EPScreen(controls: { ScopeChips(selection: $scope) }')
    expect(s).toContain('sessions.scope.')
  })

  it('manage-session detail shows approved You-earn total (1:1 booking amount, group ledger)', () => {
    const e = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
    expect(e).toContain('listOfferedSessions')
    expect(e).toContain('bookingAmountCents')
    expect(e).toContain('factRow("You earn"')
    expect(e).not.toContain('paidCents -')
  })

  it('income marker decodes tolerantly (absent means no $)', () => {
    expect(readFileSync(commands, 'utf8')).toContain('public let hasIncome: Bool?')
  })
})

describe('Build 82 Bank D sessions gaps', () => {
  const s = readFileSync(screen, 'utf8')

  it('#10 Next: only on the soonest upcoming row per section', () => {
    expect(s).toContain('soonest: !past && index == 0')
    expect(s).toContain('playRow(item, prefix: index == 0 ? prefix : nil)')
    expect(s).toContain('(soonest ? "Next:" : nil)')
  })

  it('#11 play rows lead with the session title, provider (+ junior) second', () => {
    expect(s).toContain('Text(item.session.title).fontWeight(.bold)')
    expect(s).toContain('Text(playSubtitle(item))')
    expect(s).toContain("return first.isEmpty ? name")
  })

  it('#12 cancelled play rows carry a Cancelled badge', () => {
    expect(s).toContain('Text("Cancelled")')
  })

  it('#14 chip bar hides for play-only accounts, defaulting to play', () => {
    expect(s).toContain('let showChips = isProvider || !data.offeredUp.isEmpty || !data.offeredPast.isEmpty')
    expect(s).toContain('let effective: SessionsScope = showChips ? scope : .play')
  })

  it('#15 booking detail keeps its price, suppressing the generic session price', () => {
    const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
    expect(booking).toContain('SessionDetails(session: detail.session, showSeats: false, showPrice: false)')
    expect(booking).toContain('booking.price')
    expect(booking).toContain('detail.priceText')
    const components = readFileSync('ios-native/Vamoverse/Components.swift', 'utf8')
    const start = components.indexOf('struct SessionDetails: View {')
    const details = components.slice(start, components.indexOf('struct HostedPage', start))
    expect(details).toContain('var showPrice = true')
    expect(details).toContain('if showPrice {')
    expect(details).toContain('dollarsign.circle')
  })

  it('#8 group header reserves trailing room for the menu button', () => {
    const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
    expect(inbox).toContain('.padding(.trailing, 56)')
  })
})
