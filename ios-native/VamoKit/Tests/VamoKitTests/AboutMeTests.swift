import Foundation
import Testing
@testable import VamoKit

/// UX6.1 slice E against BE2 contract v2 section 2 (About me). Contract-shaped JSON below is test-only.
struct AboutMeTests {
    @Test func aBlankIntroClearsWithAnExplicitNullAndTextIsSentTrimmedWithLFEndings() throws {
        let cleared = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AboutMeInput(aboutMe: AboutMe.wire("  \r\n "))), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(cleared?.count == 1 && cleared?["aboutMe"] is NSNull)
        #expect(AboutMe.wire("  Hello\r\nthere \n") == "Hello\nthere")
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AboutMeInput(aboutMe: "Hi"))) as? [String: Any]
        #expect(sent?["aboutMe"] as? String == "Hi" && sent?.count == 1)
        #expect(Call<AboutMeInput, Ignored>.updateAccount.operation.name == "updateAccount")
    }

    @Test func theLimitCountsUnicodeCharactersSoAnEmojiIsOne() {
        #expect(AboutMe.limit == 500 && AboutMe.counter("") == "0 / 500" && AboutMe.counter("a😀") == "2 / 500")
        let long = String(repeating: "😀", count: 520)
        #expect(AboutMe.count(AboutMe.clamp(long)) == 500 && AboutMe.clamp("short") == "short")
    }

    @Test func autosavesOnlyAChangedIntroAndTheRowSummaryIsTheFirstLineOrThePrompt() {
        #expect(!AboutMe.shouldSave(draft: "Hi ", saved: "Hi") && AboutMe.shouldSave(draft: "Hi!", saved: "Hi") && !AboutMe.shouldSave(draft: "", saved: nil) && AboutMe.shouldSave(draft: "", saved: "Hi"))
        #expect(AboutMe.summary(nil) == "Add a short intro" && AboutMe.summary("  ") == "Add a short intro" && AboutMe.summary("I play doubles.\nSecond line") == "I play doubles.")
        #expect(AboutMe.caption == "Changes save automatically." && AboutMe.title == "About you")
    }

    @Test func aBlankIntroRendersNothingOnAnyProfile() {
        #expect(AboutMe.shown(nil) == nil && AboutMe.shown("  \n") == nil && AboutMe.shown(" Hello ") == "Hello")
    }

    @Test func theThreeReadsDecodeTheIntroAndOlderResponsesWithoutTheKeyStillDecode() throws {
        let details = #"{"displayName":"Alex","email":null,"phone":null,"phoneText":null,"notifyEmail":true,"notifySms":false,"notifyPush":true,"username":"alex","findVisibility":"everyone","city":null,"photoUrl":null,"showNameInNewGroups":null,"aboutMe":"Hello"}"#
        let old = details.replacingOccurrences(of: #","aboutMe":"Hello""#, with: "")
        #expect(try VamoJSON.decoder().decode(AccountDetails.self, from: Data(details.utf8)).aboutMe == "Hello")
        #expect(try VamoJSON.decoder().decode(AccountDetails.self, from: Data(old.utf8)).aboutMe == nil)
        let profile = #"{"userId":"u","name":"Maya","username":"maya","photoUrl":null,"roleLabel":"Player","city":null,"ratingText":null,"target":null,"aboutMe":"I play doubles."}"#
        #expect(try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(profile.utf8)).aboutMe == "I play doubles.")
        #expect(try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(profile.replacingOccurrences(of: #","aboutMe":"I play doubles.""#, with: "").utf8)).aboutMe == nil)
        #expect(AccountDetails.self == AccountDetails.self)
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !AboutMeTests.source("AboutMeScreen.swift").isEmpty)) func theProfileRowsAreIndexedWithAboutMeLastAndNoDuplicateAddAChildLinkAndTheScreenAutosaves() {
        let settings = Self.source("SettingsScreens.swift")
        let profile = String(settings[settings.range(of: "private struct ProfileForm")!.lowerBound..<settings.range(of: "struct NotificationsSettingsScreen")!.lowerBound])
        #expect(profile.contains("fieldRow(.email)\n                aboutMeRow\n"), "About me follows Email (frame 33)")
        #expect(!profile.contains("profile.addChild") && !profile.contains("family#add") && !profile.contains("\"Add a child\""), "the duplicate Profile Add a child link is removed")
        #expect(profile.contains(".navigationDestination(isPresented: $aboutShown) { AboutMeScreen(initial: details.aboutMe, reload: reload, close: { aboutShown = false }) }") && profile.contains(".accessibilityIdentifier(\"profile.row.aboutMe\")"))
        let screen = Self.source("AboutMeScreen.swift")
        for token in ["try await session.api.run(.updateAccount, AboutMeInput(aboutMe: wire))", "await reload()", ".task(id: draft) {", "AboutMe.counter(draft)", "AboutMe.caption", "let clamped = AboutMe.clamp(text)"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(Self.source("ProviderScreen.swift").contains("AboutMe.shown(provider.aboutMe)") && Self.source("PlayerProfileScreen.swift").contains("AboutMe.shown(profile.aboutMe)"))
        #expect(!Self.source("PlayerProfileScreen.swift").contains("isJunior") && !Self.source("PlayerProfileScreen.swift").contains("isChild"), "no child intro")
    }

    @Test(.enabled(if: !AboutMeTests.source("AboutMeScreen.swift").isEmpty)) func theProfileRowsStackSemiboldLabelsOverFootnoteValuesAt62ptAndTheEditorTargets158pt() {
        let profile = Self.source("SettingsScreens.swift")
        for row in ["private func fieldRow(_ field: Field)", "private func staticRow(_ title: String, _ value: String)", "private var aboutMeRow: some View", "@ViewBuilder private var mobileRow: some View"] {
            let seg = profile[profile.range(of: row)!.lowerBound...].prefix(900)
            #expect(seg.contains("VStack(alignment: .leading, spacing: 2)"), "\(row)")
            #expect(seg.contains(".font(.subheadline.weight(.semibold))"), "\(row) label")
            #expect(seg.contains(".font(.footnote).epText(.secondary)"), "\(row) value")
            #expect(seg.contains(".frame(minHeight: 62)"), "\(row) height")
        }
        #expect(profile.contains("ratingValue(me) ?? \"Not set\").font(.footnote).epText(.secondary).lineLimit(2)"))
        #expect(profile.contains("PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: false, saved: reload)"))
        #expect(profile.contains(".padding(.top, 20)") && profile.contains(".padding(.bottom, 12)"))
        let screen = Self.source("AboutMeScreen.swift")
        #expect(screen.contains("Text(AboutMe.title).font(.footnote.weight(.medium))"))
        #expect(screen.contains("TextEditor(text: $draft)\n                        .frame(minHeight: 138)"), "textarea 154 pt incl. padding (frame 59)")
        #expect(screen.contains(".strokeBorder(EP.sage, lineWidth: 1)"), "unfocused sage border (frame 59)")
        #expect(screen.contains("}\n            .padding(.top, 19)"), "content top 36 pt below the header (frame 59)")
        #expect(screen.contains("EPPageScreen(title: nil, header: {") && screen.contains("EPPageHeader(title: AboutMe.title, back: { if let close { close() } else { dismiss() } })") && screen.contains(".toolbar(.hidden, for: .navigationBar)") && !screen.contains(".largeTitle"), "F15 header, large title gone (frame 59)")
        #expect(screen.contains("AboutMe.counter(draft)") && screen.contains("AboutMe.caption") && !screen.contains(".accessibilityIdentifier(\"aboutMe.visibility\")"))
    }
}
