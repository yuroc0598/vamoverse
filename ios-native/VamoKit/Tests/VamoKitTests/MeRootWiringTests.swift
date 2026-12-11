import Foundation
import Testing
@testable import VamoKit

struct MeRootWiringTests {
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

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func theMeRootLeavesPublicPagePackagesPricesAndCancelRulesOffAndTheProviderHeaderOpensThePublicPage() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("private static let leftOffRoot: Set<String> = [\"publicPage\", \"packages\", \"prices\", \"cancelRules\"]"))
        #expect(me.contains("let rows = block.rows.filter { !Self.leftOffRoot.contains($0.key) }") && me.contains("for block in layout.rootBlocks {"))
        #expect(me.contains("NavigationLink(value: link) { nameBlock }") && me.contains(".accessibilityHint(\"Open your public page\")"))
        #expect(me.contains("case .myPublicPage: return .myPublicPage") && me.contains("case .provider(let slug, _): return .provider(slug: slug)"), "the server's /me/public resolves to the owner page, not a provider slug")
        #expect(!me.contains("providerSlug"))
        #expect(me.contains("NavigationLink(value: AppLink.account) { nameBlock }") && me.contains("guard account.isProvider,"))
        #expect(me.contains("NavigationLink(value: AppLink.myPage) { nameBlock }") && me.contains(".accessibilityHint(\"Open My page\")"))
        let header = me.range(of: "if !account.isProvider {")
        let slug = me.range(of: "} else if let link = providerPublicLink {")
        let fallback = me.range(of: "NavigationLink(value: AppLink.account) { nameBlock }")
        #expect(header != nil && slug != nil && fallback != nil && header!.lowerBound < slug!.lowerBound && slug!.lowerBound < fallback!.lowerBound)
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func lessonsAndPaidHittingOpenOnCurrentWithoutTheAvailabilityShortcutAndKeepPackagesOnly() {
        let lessons = Self.source("LessonsScreen.swift")
        let current = lessons.range(of: "Text(\"Current\")")
        #expect(current != nil && !lessons.contains("When and where") && !lessons.contains("navigator.open(.coachCalendar(), isProvider: true)") && !lessons.contains("Set when I’m available"))
        #expect(lessons.contains("LessonsPacksHost(hittingOnly: hitting)"))
        for token in ["AppLink.prices", "AppLink.cancelRules", ".accessibilityIdentifier(\"me.prices\")", ".accessibilityIdentifier(\"me.cancelRules\")"] {
            #expect(!lessons.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func nameAndUsernameStayEditableFromProfile() {
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("identifier: \"profile.name\"") && settings.contains("identifier: \"profile.username\"") && !settings.contains("NameSheet"))
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func theSettingsFooterShowsVersionBuildAndCommit() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("CFBundleShortVersionString") && me.contains("CFBundleVersion") && me.contains("VamoCommit"), "footer reads version/build/commit, commit stamped by packaging")
        #expect(me.contains(".accessibilityIdentifier(\"settings.version\")") && me.contains(".textSelection(.enabled)"), "footer is selectable")
    }

    @Test(.enabled(if: MeRootWiringTests.appSources != nil)) func theMeTabOffersProgressToPlayersAndJuniors() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("case progress") && me.contains("case .progress: \"progress\""))
        #expect(me.contains("if !account.isProvider {") && me.contains("out.append(.progress)"))
        #expect(me.contains("NavigationLink(value: AppLink.myProgress) { MeHubLabel(title: \"Progress\", symbol: HubSymbol.progress) }"))
        #expect(me.contains(".accessibilityIdentifier(\"me.progress\")"))
        let look = Self.source("MeLook.swift")
        #expect(look.contains("static let progress = \"chart.bar\""))
    }
}

struct MeRootPolishWiringTests {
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

    @Test(.enabled(if: MeRootPolishWiringTests.appSources != nil)) func lessonsCarriesTheRacketAndThePortraitIsPlainWithPhotoEditingInProfile() {
        let look = Self.source("MeLook.swift")
        #expect(look.contains("case \"lessons\": \"tennis.racket\"") && !look.contains("case \"lessons\": \"calendar\""))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: EmeraldPearl.Geometry.avatarColumn, saved: reload)"))
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: false, saved: reload)"))
    }
}

struct LessonsDefinitionRowTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("LessonsScreen.swift").path) ? candidate : nil
    }()

    @Test func theServersFactLinesDecodeAndAnOlderServerStillDecodes() throws {
        let json = """
        {"current":[
          {"type":"offering","id":"off_1","title":"Private lesson","kind":"private","kindLabel":"Private","summary":"Mondays · 5–6 PM · $90","priceText":"$90","cancelText":"Free to cancel until 24 hours before.","seriesText":null,"statusLabel":null,"factLines":["60 min · $90"],"displayTitle":"Private","cancelLine":"Free to cancel until 24 hours before"},
          {"type":"offering","id":"off_2","title":"Clinic","kind":"group","kindLabel":"Group","summary":"s","priceText":"$40","cancelText":"c","seriesText":"Every Tuesdays 6 PM","statusLabel":null}
        ],"past":[]}
        """
        let all = try JSONDecoder().decode(AllOfferings.self, from: Data(json.utf8))
        #expect(all.current[0].factLines == ["60 min · $90"])
        #expect(all.current[0].shownTitle == "Private" && all.current[0].shownCancel == "Free to cancel until 24 hours before")
        #expect(all.current[1].factLines == nil && all.current[1].seriesText == "Every Tuesdays 6 PM")
        #expect(all.current[1].shownTitle == "Clinic" && all.current[1].shownCancel == "c")
    }

    @Test func onlyTheSeparatorIsBoundToThePrecedingFactAndEveryOtherSpaceStaysOrdinary() {
        let line = "Group lesson · weekly · up to 8 players · Sat 6:30–8 PM · $40 per player"
        let bound = LessonDetailLines.bindSeparators(line)
        #expect(bound == "Group lesson\u{00A0}· weekly\u{00A0}· up to 8 players\u{00A0}· Sat 6:30–8 PM\u{00A0}· $40 per player")
        #expect(bound.replacingOccurrences(of: "\u{00A0}", with: " ") == line)
        #expect(!bound.contains("\u{2060}") && bound.components(separatedBy: "\u{00A0}").count - 1 == 4, "one no-break space per separator, none inside a fact")
        #expect(LessonDetailLines.bindSeparators("60 min · $90") == "60 min\u{00A0}· $90" && LessonDetailLines.bindSeparators("Free to cancel") == "Free to cancel" && LessonDetailLines.bindSeparators("").isEmpty)
    }

    @Test(.enabled(if: LessonsDefinitionRowTests.appSources != nil)) func theLessonsScreenHasNoCalendarShortcutAndThePrivateSheetRowCarriesTheSameChevron() throws {
        let root = try #require(Self.appSources)
        let lessons = try String(contentsOf: root.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)
        #expect(!lessons.contains("navigator.open(.coachCalendar(), isProvider: true)") && !lessons.contains("lessons.calendar"), "r7: availability stays in Calendar")
        let quick = try #require(lessons.range(of: "if !item.isEvent && Self.quickKinds.contains(item.kind) {"))
        let link = try #require(lessons.range(of: "} else {\n            NavigationLink(value: item.isEvent", range: quick.upperBound..<lessons.endIndex))
        let quickRow = String(lessons[quick.lowerBound..<link.lowerBound])
        for token in ["editing = item", "if item.kind == \"private\" {", "Image(systemName: \"chevron.right\").font(.caption).epText(.accent).accessibilityHidden(true)", ".contentShape(Rectangle())", ".buttonStyle(.plain)", ".accessibilityIdentifier(\"offerings.row\")", "rowLabel(item)"] {
            #expect(quickRow.contains(token), "\(token)")
        }
        #expect(quickRow.contains("} else {\n                    rowLabel(item).contentShape(Rectangle())\n                }"))
    }

    @Test(.enabled(if: LessonsDefinitionRowTests.appSources != nil)) func theCurrentListKeepsTheServersOrderSoTheCanonicalPrivateStaysFirst() throws {
        let root = try #require(Self.appSources)
        let lessons = try String(contentsOf: root.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)
        #expect(!lessons.contains("data.current.sorted") && !lessons.contains("data.current.filter") && !lessons.contains("data.current.reversed"))
    }

    @Test(.enabled(if: LessonsDefinitionRowTests.appSources != nil)) func wrappedFactsStayUnclampedFullTextAndKeepTheRowHitArea() throws {
        let root = try #require(Self.appSources)
        let lessons = try String(contentsOf: root.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)
        for token in ["Text(LessonDetailLines.bindSeparators(line)).font(.subheadline).epText(.secondary)", ".fixedSize(horizontal: false, vertical: true)", ".accessibilityLabel(line)", "rowLabel(item).contentShape(Rectangle())"] {
            #expect(lessons.contains(token), "\(token)")
        }
        #expect(!lessons.contains(".lineLimit("), "no clamp: larger accessibility text may grow past two lines")
    }

    @Test(.enabled(if: LessonsDefinitionRowTests.appSources != nil)) func theHeaderIsOneLineBackAndOfferingsListTheirFactsNotTheirDates() throws {
        let root = try #require(Self.appSources)
        let lessons = try String(contentsOf: root.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)
        for token in [".navigationBarBackButtonHidden(true)", "Button { dismiss() } label: {", "Image(systemName: \"chevron.left\")", "Text(title).font(.headline)", ".accessibilityLabel(\"Back\")",
                      ".accessibilityIdentifier(\"lessons.back\")", "ForEach(lines, id: \\.self) { line in", "Text(LessonDetailLines.bindSeparators(line))", "} else if let lines = item.factLines {", "Text(item.shownTitle).fontWeight(.bold)", "Text(item.shownCancel)"] {
            #expect(lessons.contains(token), "\(token)")
        }
    }
}
