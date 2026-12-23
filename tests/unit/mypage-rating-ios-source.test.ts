import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/MyPageEditScreen.swift', 'utf8')
const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')
const copy = readFileSync('ios-native/VamoKit/Sources/VamoKit/MyPageEdit.swift', 'utf8')

describe("177 Rating · area sheet (build #10)", () => {
  it('stores the coach role label and sends it with provider update', () => {
    expect(models).toContain('public let roleLabel: String?')
    expect(commands).toContain('public var roleLabel: String?')
    expect(commands).toContain('try c.encodeIfPresent(roleLabel, forKey: .roleLabel)')
    expect(screen).toContain('FormField(MyPageEditCopy.roleField, text: $role, identifier: "mypageEdit.role")')
    expect(screen).toContain('Self.roleText(settings)')
    expect(copy).toContain('public static let roleField = "Role"')
  })

  it('edits Rating as free text on both sheets and saves via players.update', () => {
    expect(screen).toContain('FormField(MyPageEditCopy.ratingField, text: $rating, identifier: "mypageEdit.rating")')
    expect(screen).toContain('func savePlayerRating(session: SessionStore, toasts: Toasts, player: Player, text: String) async -> Bool')
    expect(screen).toContain('RatingScreen.parse(text, fallback: shown.kind)')
    expect(screen).toContain('try await session.api.run(.updatePlayer, input)')
    expect(settings).toContain('static func parse(_ raw: String, fallback: RatingKind) -> (RatingKind, Double?)?')
  })

  it('titles the sheets per the mock and keeps Area on its existing commands', () => {
    expect(screen).toContain('Text(MyPageEditCopy.roleRatingAreaTitle)')
    expect(screen).toContain('Text(MyPageEditCopy.ratingAreaTitle)')
    expect(screen).toContain('try await session.api.run(.updateCoachSettings, input)')
    expect(screen).toContain('try await session.api.run(.updateAccount, patch)')
  })

  it('shows ratings without the source suffix on the page summaries', () => {
    const page = readFileSync('ios-native/Vamoverse/MyPageScreen.swift', 'utf8')
    const format = readFileSync('ios-native/VamoKit/Sources/VamoKit/Formatting.swift', 'utf8')
    expect(format).toContain('public static func ratingShort(_ r: Rating) -> String')
    expect(format).toContain('public static func levelShortSummary(ratings: [Rating]?, tier: String?) -> String?')
    expect(screen).toContain('VamoFormat.levelShortSummary(ratings: $0.ratings, tier: $0.tier)')
    expect(page).toContain('VamoFormat.levelShortSummary(ratings: $0.ratings, tier: $0.tier)')
    expect(page).toContain('VamoFormat.levelShortSummary(ratings: publicProvider.ratings, tier: publicProvider.tier)')
  })

  it('reads the server-resolved role label for coach summaries', () => {
    const page = readFileSync('ios-native/Vamoverse/MyPageScreen.swift', 'utf8')
    expect(models).toContain('public let roleLabel: String?')
    expect(screen).toContain('let role = provider?.roleLabel ?? Self.roleText(settings)')
    expect(page).toContain('let roleName = publicProvider.roleLabel ?? (settings.offersCoaching ? "Coach" : "Paid hitter")')
  })
})
