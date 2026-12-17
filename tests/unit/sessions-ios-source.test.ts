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
    expect(readFileSync(look, 'utf8')).toContain('case "sessions": "calendar"')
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
    expect(s).toContain('bookingsMine')
    expect(s).not.toContain('offeringsAll')
    expect(s).toContain('sessionsOffered')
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
    expect(s).toContain('sessionsOffered')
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
    expect(e).toContain('sessionsOffered')
    expect(e).toContain('bookingAmountCents')
    expect(e).toContain('factRow("You earn"')
    expect(e).not.toContain('paidCents -')
  })

  it('income marker decodes tolerantly (absent means no $)', () => {
    expect(readFileSync(commands, 'utf8')).toContain('public let hasIncome: Bool?')
  })
})
