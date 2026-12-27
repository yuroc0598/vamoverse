import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/EditProfileScreen.swift', 'utf8')
const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')

describe('Edit profile rating row (build #10 follow-up)', () => {
  it('keeps the server role label on the models without a custom role field', () => {
    expect(models).toContain('public let roleLabel: String?')
    expect(commands).toContain('public var roleLabel: String?')
    expect(commands).toContain('try c.encodeIfPresent(roleLabel, forKey: .roleLabel)')
    expect(edit).not.toContain('roleField')
    expect(edit).not.toContain('mypageEdit.role')
  })

  it('opens the shared rating screen from the Rating row', () => {
    expect(edit).toContain('EditProfileSwitchRow(title: "Rating"')
    expect(edit).toContain('RatingScreen(player: me, reload: reload, close:')
    expect(edit).toContain('RatingScreen.display($0).text')
    expect(settings).toContain('static func parse(_ raw: String, fallback: RatingKind) -> (RatingKind, Double?)?')
    expect(settings).toContain('"Changes save automatically."')
    expect(settings).toContain('.accessibilityIdentifier("profile.rating.autosave")')
    expect(settings).toContain('KeypadField(label: "Rating", placeholder: "UTR 4.5 or NTRP 3.0", text: $text, alignment: .natural, keyboard: .default, capitalization: .allCharacters, autocorrect: false,\n                                    identifier: "profile.rating", onEnd: { save() })')
  })

  it('shows ratings without the source suffix on the Me label', () => {
    const format = readFileSync('ios-native/VamoKit/Sources/VamoKit/Formatting.swift', 'utf8')
    expect(format).toContain('public static func ratingShort(_ r: Rating) -> String')
    expect(format).toContain('public static func levelShortSummary(ratings: [Rating]?, tier: String?) -> String?')
    expect(me).toContain('VamoFormat.levelShortSummary(ratings: player.ratings, tier: player.tier)')
  })

  it('reads the server-resolved role for the Me label', () => {
    expect(models).toContain('public let roleLabel: String?')
    expect(me).toContain('extras?.settings?.offersCoaching == true { return "Coach" }')
  })
})
