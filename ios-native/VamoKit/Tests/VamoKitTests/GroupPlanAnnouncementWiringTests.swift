import Foundation
import Testing
@testable import VamoKit

struct GroupPlanAnnouncementWiringTests {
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

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test(.enabled(if: GroupPlanAnnouncementWiringTests.appSources != nil)) func thePlanIsAlwaysAPlainFactBetweenPlaceAndDescriptionShowingTheRealPlanOrTheEmptyCopy() {
        let details = Self.source("GroupDetailsScreen.swift")
        let facts = Self.section(of: details, from: "            Section {\n                if let time", to: "            Section {\n                if announcements.items.isEmpty")
        #expect(!facts.isEmpty)
        let line = "fact(GroupDetailsCopy.plan, GroupPlanText.shown(details.plan))"
        #expect(Self.count(of: line, in: details) == 1 && Self.count(of: "GroupDetailsCopy.plan", in: details) == 1)
        let place = facts.range(of: "fact(GroupDetailsCopy.place")
        let plan = facts.range(of: line)
        let description = facts.range(of: "fact(GroupDetailsCopy.description")
        #expect(place != nil && plan != nil && description != nil)
        if let place, let plan, let description { #expect(place.lowerBound < plan.lowerBound && plan.lowerBound < description.lowerBound) }
        #expect(!facts.contains("if let plan") && !facts.contains("details.description ?? details.plan") && !facts.contains("details.plan ?? "))
        #expect(!Self.section(of: details, from: "    @ViewBuilder private func fact(", to: "    @ViewBuilder private func row(").contains("Button"))
    }

    @Test(.enabled(if: GroupPlanAnnouncementWiringTests.appSources != nil)) func eachAnnouncementRowLeadsWithTheProjectedAuthorAvatarAndKeepsItsBodyTimePinnedAndJump() {
        let details = Self.source("GroupDetailsScreen.swift")
        let row = Self.section(of: details, from: "    @ViewBuilder private func row(_ record: AnnouncementRecord) -> some View {", to: "    private func load() async {")
        #expect(!row.isEmpty)
        #expect(row.contains("HStack(alignment: .top, spacing: AnnouncementRowLook.avatarGap) {"))
        #expect(Self.count(of: "RecordAvatar(author: record.author, size: AnnouncementRowLook.avatarSize)", in: row) == 1)
        #expect(Self.count(of: "record.author", in: row) == 1 && !row.contains("author.photoUrl") && !row.contains("record.author.label"))
        #expect(row.contains("Text(record.text).fixedSize(horizontal: false, vertical: true)"))
        #expect(row.contains("Text(GroupDetailsCopy.announcementLine(when: VamoFormat.dateTime(record.sentAt, timeZone: defaultTimeZone), pinned: record.pinned))"))
        #expect(row.contains(".frame(minHeight: AnnouncementRowLook.minHeight)"))
        #expect(row.contains("if let target = GroupRecords.jumpTarget(record.jump) {"))
        #expect(row.contains("Button { push = .anchor(target) } label: { LocalPushLabel { line } }"))
        #expect(Self.count(of: "NavigationLink", in: row) == 0 && Self.count(of: "push = .anchor(", in: row) == 1 && Self.count(of: "AnchoredMessagesScreen(", in: row) == 0)
        #expect(Self.count(of: "AnchoredMessagesScreen(", in: details) == 1 && details.contains("        case .anchor(let target):\n            AnchoredMessagesScreen(threadId: threadId, messageId: target, context: context)"))
        #expect(row.contains("} else {\n            line.accessibilityIdentifier(\"details.announcement.\\(record.id)\")"))
        #expect(Self.count(of: "details.announcement.", in: row) == 2)
    }

    @Test(.enabled(if: GroupPlanAnnouncementWiringTests.appSources != nil)) func theAvatarIsNeverAProfileActionOrALookupAndNoEditEntryIsAdded() {
        let details = Self.source("GroupDetailsScreen.swift")
        let row = Self.section(of: details, from: "    @ViewBuilder private func row(_ record: AnnouncementRecord) -> some View {", to: "    private func load() async {")
        for token in ["profileTap", "AppLink", "ChatProfileTap", "session.api.run(.players", "onTapGesture", "photoUrl", "FaceAvatar(", "GroupFace"] {
            #expect(!row.contains(token), "\(token)")
        }
        #expect(Self.count(of: "Button", in: row) == 1, "the only control on the row is the jump button")
        for token in ["details.can.edit", "\"Edit\"", "can.edit"] { #expect(!details.contains(token), "\(token)") }
        #expect(Self.count(of: "AnnouncementRowLook.", in: details) == 3)
        #expect(Self.count(of: "GroupPlanText.", in: details) == 1)
    }
}
