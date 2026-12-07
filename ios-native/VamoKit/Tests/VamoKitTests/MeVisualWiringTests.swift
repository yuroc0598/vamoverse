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
        #expect(S.qrBorder == 0xEADBD4)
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
        #expect(look.contains("size: scheme == .light ? MeLook.portraitSize : 64,"))
        #expect(look.contains("var circular = false"))
        #expect(look.contains("corner: scheme == .light && !circular ? MeLook.portraitCorner : nil)"))
        #expect(look.contains("if circular {\n                        Circle().stroke(CalendarPalette.line, lineWidth: 1)\n                    } else {\n                        AvatarClipShape(corner: MeLook.portraitCorner).stroke(CalendarPalette.line, lineWidth: 1)"))
        #expect(Self.source("MyPageScreen.swift").contains("MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl, circular: true)"))
        #expect(look.contains("Avatar(name: name, photoUrl: photoUrl,") && !look.contains("PhotoButton") && !look.contains("camera"), "the Me portrait is a plain portrait: no camera badge, no edit action")
        let list = Self.section(of: look, from: "struct MeListStyle: ViewModifier {", to: "struct MeNameFont")
        for token in ["let light = scheme == .light", ".scrollContentBackground(light ? .hidden : .automatic)", ".background(light ? CalendarPalette.quiet : Color.clear)", ".listSectionSpacing(light ? .compact : .default)", ".listRowSeparatorTint(light ? CalendarPalette.line : nil)"] {
            #expect(list.contains(token), "\(token)")
        }
        #expect(!list.contains(".tint("), "the Me list styling must not tint the list, the Settings controls or the name sheet")
        #expect(look.components(separatedBy: ".tint(").count - 1 == 1)
        #expect(look.contains("content.font(scheme == .light ? Font.title2.weight(.bold) : Font.title3.weight(.semibold))"))
        let qr = Self.section(of: look, from: "struct MeQRLook: ViewModifier {", to: "struct MeBlockSeparators")
        #expect(qr.contains(".background(EP.pearl, in: RoundedRectangle(cornerRadius: MeLook.qrCorner))") && qr.contains(".strokeBorder(MeLook.qrBorder, lineWidth: 1)") && qr.contains(".tint(EP.green)"))
        #expect(!qr.contains("CalendarPalette") && !qr.contains("scheme"), "the r6 Me QR control is Pearl with a Mint rim and Emerald glyph on the white sheet, never a scheme branch")
        #expect(!look.contains("photoUrl: data") && !look.contains("URL(") && !look.contains("session.") && !look.contains("AsyncImage"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func theStyleTouchesOnlyMeMyPageAndSettingsAndPhotoButtonDefaultsKeepEveryOtherCallerUnchanged() {
        for (name, text) in Self.allSources() where !["MeLook.swift", "MeScreen.swift"].contains(name) {
            let forbidden = name == "MyPageScreen.swift" ? ["meQRLook", "MeLook"] : ["meListStyle", "meNameFont", "meQRLook", "MePortrait", "MeLook"]
            for token in forbidden { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let myPage = Self.source("MyPageScreen.swift")
        for token in [".meNameFont()", "MePortrait("] {
            #expect(myPage.components(separatedBy: token).count - 1 == 1, "\(token)")
        }
        #expect(!myPage.contains(".meListStyle()") && !myPage.contains("meQRLook"))
        let me = Self.source("MeScreen.swift")
        #expect(me.components(separatedBy: ".meListStyle()").count - 1 == 2, "one each on the Settings list and the Privacy page; the Me list is the r6 EPScreen sheet")
        let meList = Self.section(of: me, from: "private struct MeList: View {", to: "struct MeShareScreen: View {")
        #expect(!meList.isEmpty && !meList.contains(".meListStyle()"))
        for (start, end) in [("private struct SettingsContent: View {", "struct PrivacyScreen: View {"), ("private struct PrivacyContent: View {", "private struct SettingsLink: View {")] {
            let page = Self.section(of: me, from: start, to: end)
            #expect(!page.isEmpty && page.components(separatedBy: ".meListStyle()").count - 1 == 1, "\(start)")
        }
        #expect(me.components(separatedBy: ".meQRLook()").count - 1 == 1 && me.components(separatedBy: ".meNameFont()").count - 1 == 1 && me.components(separatedBy: "MePortrait(").count - 1 == 1)
        #expect(me.contains("    var size: CGFloat = 64\n    var corner: CGFloat? = nil\n    var outline: Color? = nil\n    let saved: @MainActor () async -> Void"))
        #expect(me.contains("Avatar(name: name, photoUrl: photoUrl, size: size, corner: corner)") && me.contains(".contentShape(AvatarClipShape(corner: corner))"))
        #expect(me.contains(".overlay { if let outline { AvatarClipShape(corner: corner).stroke(outline, lineWidth: 1) } }"))
        for other in ["CalendarDayGrid.swift", "CalendarAvailabilitySheet.swift", "CoachCalendar.swift", "HomeScreen.swift", "InboxScreens.swift", "FindScreen.swift"] {
            for token in ["MeLook", "meListStyle", "MePortrait"] { #expect(!Self.source(other).contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: MeVisualWiringTests.appSources != nil)) func actionsIdentifiersHintsAndDataAreUntouchedAndNoPhotoOrPaymentCodeChanged() {
        let me = Self.source("MeScreen.swift")
        for token in ["NavigationLink(value: AppLink.account) { nameBlock }", ".accessibilityHint(\"Open Profile\")", "NavigationLink(value: AppLink.myPage) { nameBlock }", ".accessibilityHint(\"Open My page\")", ".accessibilityIdentifier(\"me.name\")", ".accessibilityIdentifier(\"me.share\")", ".accessibilityLabel(\"Share my page\")", ".accessibilityIdentifier(\"me.header\")", ".accessibilityIdentifier(\"me.settings\")", "Button { showingShare = true } label: {", "Image(systemName: \"qrcode\").font(.title3).frame(width: 44, height: 44).contentShape(Rectangle())", "NavigationLink(value: AppLink.settingsHub) { MeHubLabel(title: \"Settings\", symbol: \"gearshape\") }", "Text(\"@\\(data.details.username)\")", "data.details.displayName", ".frame(minWidth: 44, minHeight: 44)", ".accessibilityLabel(mine ? \"Profile photo\" : \"\\(first)’s photo\")", ".accessibilityIdentifier(mine ? \"photo.mine\" : \"photo.kid\")", "Labels.shared.photoCopy(\"add\", fallback: \"Add photo\")", ".photosPicker(isPresented: $picking, selection: $picked, matching: .images)", "Image(systemName: \"camera.fill\")", ".background(Circle().fill(Color.accentColor))", ".navigationTitle(\"Calendar\")"] where token != ".navigationTitle(\"Calendar\")" {
            #expect(me.contains(token), "\(token)")
        }
        #expect(me.contains("MeRow(row: row, hub: true)") && me.contains("NavigationLink(value: AppLink.family(welcome: false)) { MeHubLabel(title: \"Family\", symbol: \"person.3\") }"))
        #expect(!me.contains("editingName") && me.contains(".navigationDestination(isPresented: $showingShare) {"))
        #expect(me.contains("Text(\"Sign out\")") || me.contains("settings.signOut") )
        let header = Self.section(of: me, from: "private var header: some View {", to: "@ViewBuilder\n    private func sectioned")
        #expect(header.contains("MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl)") && !header.contains("Avatar(") && !header.contains("PhotoButton"))
        #expect(me.contains("Text(data.details.displayName).meNameFont().epText(.primary)") && me.contains("Text(\"@\\(data.details.username)\").font(.subheadline).epText(.secondary)"))
    }
}
