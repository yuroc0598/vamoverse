import Foundation
import Testing
@testable import VamoKit

struct MeVisualWiringTests {
    private typealias S = CalendarPaletteSpec

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theMeTokensAreTheFrozenR4ValuesAndTheQRGlyphMeetsAAOnItsTint() {
        #expect(S.qrBorder == EmeraldPearl.hairline)
        #expect(S.contrast(S.accent, S.tint) >= 4.5)
        #expect(S.contrast(S.ink, S.surface) >= 4.5 && S.contrast(S.muted, S.surface) >= 4.5 && S.contrast(S.muted, S.quiet) >= 4.5)
        #expect(S.contrast(S.line, S.surface) < 1.5)
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("ME VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func everyMeStyleAppliesInLightOnlyAndEachDarkBranchIsTheOriginalValue() {
        let look = Self.source("MeLook.swift")
        for token in ["static let portraitSize: CGFloat = 72", "static let portraitCorner: CGFloat = 12", "static let qrCorner: CGFloat = 8", "static let qrBorder = EP.mint", "static let rowMinHeight: CGFloat = 52"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains("size: size ?? (scheme == .light ? MeLook.portraitSize : 64),"))
        #expect(look.contains("var circular = false"))
        #expect(look.contains("corner: scheme == .light && !circular ? MeLook.portraitCorner : nil)"))
        #expect(look.contains("if circular {\n                        Circle().stroke(CalendarPalette.line, lineWidth: 1)\n                    } else {\n                        AvatarClipShape(corner: MeLook.portraitCorner).stroke(CalendarPalette.line, lineWidth: 1)"))
        #expect(Self.source("MeProfile.swift").contains("Avatar(name: liveName, photoUrl: details.photoUrl, size: MeProfileLook.photo, light: true)"))
        #expect(look.contains("Avatar(name: name, photoUrl: photoUrl,") && !look.contains("PhotoButton") && !look.contains("camera"), "the Me portrait is a plain portrait: no camera badge, no edit action")
        let list = Self.section(of: look, from: "struct MeListStyle: ViewModifier {", to: "struct MeNameFont")
        for token in ["let light = scheme == .light", ".scrollContentBackground(light ? .hidden : .automatic)", ".background(light ? CalendarPalette.quiet : Color.clear)", ".listSectionSpacing(light ? .compact : .default)", ".listRowSeparatorTint(light ? CalendarPalette.line : nil)"] {
            #expect(list.contains(token), "\(token)")
        }
        #expect(!list.contains(".tint("), "the Me list styling must not tint the list, the Settings controls or the name sheet")
        #expect(look.components(separatedBy: ".tint(").count - 1 == 1)
        #expect(look.contains("content.font(scheme == .light ? Font.title2.weight(.bold) : Font.title3.weight(.semibold))"))
        let qr = Self.section(of: look, from: "struct MeQRLook: ViewModifier {", to: "struct MeBlockSeparators")
        #expect(qr.contains(".background(EP.white, in: RoundedRectangle(cornerRadius: MeLook.qrCorner))") && qr.contains(".strokeBorder(MeLook.qrBorder, lineWidth: 1)") && qr.contains(".tint(EP.green)"))
        #expect(!qr.contains("CalendarPalette") && !qr.contains("scheme"), "the r6 Me QR control is Pearl with a Mint rim and Emerald glyph on the white sheet, never a scheme branch")
        #expect(!look.contains("photoUrl: data") && !look.contains("URL(") && !look.contains("session.") && !look.contains("AsyncImage"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func theStyleTouchesOnlyMeProfileAndSettingsAndPhotoButtonDefaultsKeepEveryOtherCallerUnchanged() {
        for (name, text) in Self.allSources() where !["MeLook.swift", "MeScreen.swift", "MeProfile.swift"].contains(name) {
            let forbidden: [String]
            if ["EditProfileScreen.swift", "ShareProfileScreen.swift", "CoachProfileEdit.swift"].contains(name) { forbidden = ["meListStyle", "meNameFont", "meQRLook", "MeLook"] } else { forbidden = ["meListStyle", "meNameFont", "meQRLook", "MePortrait", "MeLook"] }
            for token in forbidden { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let profile = Self.source("MeProfile.swift")
        for token in ["Avatar(name: liveName", "MeProfileHeaderButton("] {
            #expect(profile.contains(token), "\(token)")
        }
        #expect(!profile.contains(".meListStyle()") && !profile.contains("meQRLook"))
        let me = Self.source("MeScreen.swift")
        #expect(me.components(separatedBy: ".meListStyle()").count - 1 == 0, "no Me or Settings page keeps the legacy list style")
        for (start, end, count) in [("private struct SettingsContent: View {", "struct PrivacyScreen: View {", 0), ("private struct PrivacyContent: View {", "struct LegalScreen: View {", 0)] {
            let page = Self.section(of: me, from: start, to: end)
            #expect(!page.isEmpty && page.components(separatedBy: ".meListStyle()").count - 1 == count, "\(start)")
        }
        #expect(!profile.contains(".meQRLook()") && !profile.contains(".meNameFont()") && !profile.contains("MePortrait("))
        #expect(me.components(separatedBy: ".meQRLook()").count - 1 == 0 && me.components(separatedBy: ".meNameFont()").count - 1 == 0 && me.components(separatedBy: "MePortrait(").count - 1 == 0)
        #expect(me.contains("    var size: CGFloat = 64\n    var corner: CGFloat? = nil\n    var outline: Color? = nil\n    var badge = true\n    var badgeLight = false\n    let saved: @MainActor () async -> Void"))
        #expect(me.contains("Avatar(name: name, photoUrl: photoUrl, size: size, corner: corner)") && me.contains(".contentShape(AvatarClipShape(corner: corner))"))
        #expect(me.contains(".overlay { if let outline { AvatarClipShape(corner: corner).stroke(outline, lineWidth: 1) } }"))
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "CoachCalendar.swift", "HomeScreen.swift", "InboxScreens.swift", "FindScreen.swift"] {
            for token in ["MeLook", "meListStyle", "MePortrait"] { #expect(!Self.source(other).contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func actionsIdentifiersHintsAndDataAreUntouchedAndNoPhotoOrPaymentCodeChanged() {
        let profile = Self.source("MeProfile.swift")
        for token in ["NavigationLink(value: AppLink.editProfile)", "NavigationLink(value: AppLink.shareProfile)", ".accessibilityIdentifier(\"me.editProfile\")", ".accessibilityIdentifier(\"me.share\")", ".accessibilityIdentifier(\"me.header\")", ".accessibilityIdentifier(\"me.settings\")", "NavigationLink(value: AppLink.settingsHub)", "Text(\"@\\(liveUsername)\")", "liveName", ".frame(minHeight: 44)"] {
            #expect(profile.contains(token), "\(token)")
        }
        #expect(profile.contains("NavigationLink(value: AppLink.family(welcome: false))"))
        #expect(!profile.contains("editingName"))
        let me = Self.source("MeScreen.swift")
        for token in [".accessibilityLabel(mine ? \"Profile photo\" : \"\\(first)’s photo\")", ".accessibilityIdentifier(mine ? \"photo.mine\" : \"photo.kid\")", ".sheet(isPresented: $choosing) {", "let rows = PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable)", "case .takePhoto:", "case .chooseFromLibrary:", "Button(Labels.shared.photoCopy(\"remove\", fallback: \"Remove photo\"), role: .destructive) { dismissThen { confirmRemove = true } }", ".photosPicker(isPresented: $picking, selection: $picked, matching: .images)", "Image(systemName: \"camera.fill\")", ".background(Circle().fill(badgeLight ? Color.white : Color.accentColor))"] {
            #expect(me.contains(token), "\(token)")
        }
        #expect(me.contains("Text(\"Sign out\")") || me.contains("settings.signOut") )
        #expect(!profile.contains("PhotoButton("), "the Me header avatar opens nothing; Edit profile owns the photo button")
        #expect(Self.source("EditProfileScreen.swift").contains("PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: true, badgeLight: true, saved: reload)"))
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func theOwnPhotoSheetOmitsTheHeadingWhileTheKidSheetKeepsItsTitleAndNote() {
        let me = Self.source("MeScreen.swift")
        #expect(!me.contains("Text(mine ? \"Your photo\""))
        #expect(me.contains("if !mine {") && me.contains("Text(\"\\(first)’s photo\")"))
        #expect(me.contains("Text(\"Only \\(first)’s coaches see it.\")"))
    }
}
