import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsSubtitleTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("GroupDetailsScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private func thread(kind: String = "offering", subtitle: String?) -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: "3.5 Doubles Clinic", kind: kind, subtitle: subtitle)
    }

    @Test func theSubtitleIsShownOnlyWhenTheThreadHasARealOneAndIsOtherwiseOmittedWithNoPlaceholder() {
        #expect(GroupDetailsLook.subtitle("Wed 6 PM · 6 players") == "Wed 6 PM · 6 players")
        #expect(GroupDetailsLook.subtitle("  Dec 21–23  ") == "Dec 21–23")
        #expect(GroupDetailsLook.subtitle(nil) == nil)
        #expect(GroupDetailsLook.subtitle("") == nil)
        #expect(GroupDetailsLook.subtitle("   \n\t ") == nil)
        #expect(GroupDetailsLook.subtitle("Tue/Thu 4 PM · 8 kids") == "Tue/Thu 4 PM · 8 kids", "units and inner spacing are kept")
    }

    @Test func theDetailsSubtitleIsExactlyWhatTheChatHeaderShowsForTheSameThread() {
        for raw in ["Wed 6 PM · 6 players", "Dec 21–23", "1 player", "  Tue/Thu 4 PM · 8 kids  ", nil, "", "   "] as [String?] {
            let t = thread(subtitle: raw)
            let header = GroupChat.header(t)?.subtitle
            #expect(GroupDetailsLook.subtitle(header) == header, "the push site hands over the header value, the screen keeps it as it is")
            #expect(header == GroupDetailsLook.subtitle(raw), "both read the same thread value the same way")
        }
        #expect(GroupChat.header(thread(kind: "direct", subtitle: "x")) == nil)
    }

    @Test(.enabled(if: GroupDetailsSubtitleTests.appSources != nil)) func theOnlyPushSiteHandsOverTheThreadHeaderSubtitleAndNoLiteralOrDetailsFieldIsUsed() {
        let inbox = Self.source("InboxScreens.swift")
        let call = "GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() }) { page in"
        #expect(inbox.contains(call) && inbox.components(separatedBy: "GroupDetailsScreen(").count - 1 == 1)
        var uses = 0
        if let root = Self.appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) {
            for name in names where name.hasSuffix(".swift") { uses += Self.source(name).components(separatedBy: "GroupDetailsScreen(").count - 1 }
        }
        #expect(uses == 1, "no other construction of the screen exists")
        let screen = Self.source("GroupDetailsScreen.swift")
        #expect(!screen.contains("details.subtitle ") && !screen.contains("details?.subtitle") && !screen.contains("\\(details.members") , "the subtitle is never derived from the Details DTO or composed on the client")
    }

    @Test(.enabled(if: GroupDetailsSubtitleTests.appSources != nil)) func theNavigationBarShowsTheTwoLineTitleOnlyForARealSubtitleAndKeepsTheNativeTitleBackAndAnnounce() throws {
        let screen = Self.source("GroupDetailsScreen.swift")
        let head = Self.section(of: screen, from: "struct GroupDetailsScreen: View {", to: "    private func content(")
        for token in ["let subtitle: String?", ".navigationTitle(details?.title ?? GroupDetailsCopy.detailsTitle(kind: kind))", ".navigationBarTitleDisplayMode(.inline)",
                      "if let subtitle = GroupDetailsLook.subtitle(subtitle) {",
                      "ToolbarItem(placement: .principal) { GroupDetailsTitleView(title: details?.title ?? GroupDetailsCopy.detailsTitle(kind: kind), subtitle: subtitle).frame(maxWidth: GroupDetailsLook.titleMaxWidth) }"] {
            #expect(head.contains(token), "\(token)")
        }
        let toolbar = Self.section(of: head, from: ".toolbar {", to: ".task(id: context())")
        #expect(toolbar.components(separatedBy: "ToolbarItem(").count - 1 == 4 && !toolbar.contains("topBarLeading") && toolbar.components(separatedBy: "topBarTrailing").count - 1 == 3 && toolbar.contains("if let details, let opened = loadedFor, GroupDetailsEdit.offered(details, loaded: opened, current: context()) {") && toolbar.components(separatedBy: ".accessibilityIdentifier(\"details.edit\")").count - 1 == 3 && !toolbar.contains("navigationBarBackButtonHidden"), "the principal slot plus the one capability-gated trailing Edit entry in three compiler branches, Back stays native")
        #expect(!head.contains("dismiss"), "Back is the native one: the Details screen never dismisses itself")
        let parts = screen.components(separatedBy: "private struct GroupDetailsTitleView: View {")
        #expect(parts.count == 2)
        let body = parts.last ?? ""
        for token in ["VStack(spacing: 1) {", "Text(title).font(.headline).epText(.primary, surface: .green).lineLimit(2).truncationMode(.tail)",
                      "Text(subtitle).font(.caption).epText(.secondary, surface: .green).lineLimit(1).truncationMode(.head).accessibilityIdentifier(\"details.subtitle\")",
                      ".frame(maxWidth: .infinity)", ".accessibilityElement(children: .combine)", ".accessibilityAddTraits(.isHeader)"] {
            #expect(body.contains(token), "\(token)")
        }
        #expect(!body.contains("Text(\"") && !body.contains("minimumScaleFactor") && !body.contains("fixedSize") && !body.contains("accessibilityLabel"), "no literal, the spoken text comes from the full strings")
        for token in ["if GroupRecords.canAnnounce(details) {", ".accessibilityIdentifier(\"details.announce\")", "AnnounceScreen(threadId: threadId, context: context) { change in await posted(change) }"] {
            #expect(screen.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: GroupDetailsSubtitleTests.appSources != nil)) func theSubtitlePreservesTheGroupFactsDescriptionMembersAndAnnouncementContext() {
        let screen = Self.source("GroupDetailsScreen.swift")
        for token in ["fact(GroupDetailsCopy.plan, GroupPlanText.shown(details.plan))", "fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)",
                      "Text(GroupDetailsCopy.noAnnouncements).epText(.secondary).accessibilityIdentifier(\"details.noAnnouncements\")",
                      "Text(GroupDetailsCopy.announcementLine(when: VamoFormat.dateTime(record.sentAt, timeZone: defaultTimeZone), pinned: record.pinned))",
                      "FaceAvatar(face: member.face, size: 30)", ".accessibilityIdentifier(\"details.member\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("canEdit") && !screen.contains("Button(\"Edit\")"))
    }
}
