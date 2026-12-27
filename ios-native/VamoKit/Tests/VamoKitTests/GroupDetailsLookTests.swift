import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsLookTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("GroupDetailsScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func filesContaining(_ token: String) -> [String] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") && source($0).contains(token) }.sorted()
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func factsGoSideBySideOnlyInLightAndBelowAccessibilitySizesOtherwiseTheyKeepTheStackedRows() {
        #expect(GroupDetailsLook.FactLayout.of(light: true, accessibilitySize: false) == .sideBySide)
        #expect(GroupDetailsLook.FactLayout.of(light: true, accessibilitySize: true) == .stacked)
        #expect(GroupDetailsLook.FactLayout.of(light: false, accessibilitySize: false) == .stacked)
        #expect(GroupDetailsLook.FactLayout.of(light: false, accessibilitySize: true) == .stacked)
    }

    @Test func theAnnounceButtonTokensAreTheDeepSageFillWithWhiteInkAndAtLeastAFortyFourPointTarget() {
        #expect(GroupDetailsLook.announceFill == EmeraldPearl.green && GroupDetailsLook.announceInk == EmeraldPearl.white)
        #expect(GroupDetailsLook.announceMinHeight >= 44 && GroupDetailsLook.announceMinWidth >= 44)
        #expect(GroupDetailsLook.announceHorizontalPadding == 10 && GroupDetailsLook.announceCorner == 10 && GroupDetailsLook.factGap == 16)
        #expect(GroupLookSpec.contrast(GroupDetailsLook.announceInk, GroupDetailsLook.announceFill) >= 5.2)
    }

    @Test(.enabled(if: GroupDetailsLookTests.appSources != nil)) func theFactRowsKeepTheirExistingGatingAndGainOnlyTheLightSideBySideLayout() {
        let details = Self.source("GroupDetailsScreen.swift")
        for line in ["if let time = details.time { fact(GroupDetailsCopy.time, time) }",
                     "if let place = details.place { fact(GroupDetailsCopy.place, place.note.map { \"\\(place.name) · \\($0)\" } ?? place.name) }",
                     "fact(GroupDetailsCopy.plan, GroupPlanText.shown(details.plan))",
                     "fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)"] {
            #expect(details.contains(line), "\(line)")
        }
        #expect(details.contains(".padding(.vertical, 2)\n            .listRowBackground(Color.clear)\n            .listRowSeparator(.hidden)"), "the 19 info rows pitch 24-25 per the locked mock")
        #expect(details.contains(".environment(\\.defaultMinListRowHeight, 20)"), "the 19 list floor drops below the 24.5 content so the mock pitch rules")
        let fact = Self.section(of: details, from: "    @ViewBuilder private func fact(", to: "    @ViewBuilder private func row(")
        #expect(fact.contains("switch GroupDetailsLook.FactLayout.of(light: true, accessibilitySize: typeSize.isAccessibilitySize) {"))
        #expect(fact.contains("case .sideBySide:") && fact.contains("case .stacked:"))
        #expect(fact.contains("HStack(alignment: .firstTextBaseline, spacing: GroupDetailsLook.factGap) {"))
        #expect(fact.contains("Text(label).font(.subheadline).epText(.secondary).fixedSize(horizontal: true, vertical: false).layoutPriority(1)"))
        #expect(fact.contains("Text(value).multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true).lineLimit(1).frame(maxWidth: .infinity, alignment: .trailing)"))
        #expect(fact.components(separatedBy: ".lineLimit(1)").count - 1 == 1)
        #expect(fact.contains("VStack(alignment: .leading, spacing: 2) {") && fact.contains("Text(label).font(.caption).epText(.secondary)") && fact.contains("Text(value).fixedSize(horizontal: false, vertical: true)"))
        #expect(fact.components(separatedBy: ".accessibilityElement(children: .combine)").count - 1 == 2)
        for token in ["Button", "NavigationLink", "onTapGesture", "Link(", "openURL", "Map", "truncationMode"] { #expect(!fact.contains(token), "\(token)") }
    }

    @Test(.enabled(if: GroupDetailsLookTests.appSources != nil)) func theAnnounceLinkKeepsItsGateDestinationTargetAndIdentifierAndOnlyItsLabelGainsTheLightDarkFill() {
        let details = Self.source("GroupDetailsScreen.swift")
        #expect(details.components(separatedBy: "AnnounceScreen(").count - 1 == 1)
        let link = Self.section(of: details, from: "                    if GroupRecords.canAnnounce(details) {", to: "            Section {\n                ForEach(Array(details.members.enumerated())")
        #expect(link.contains("Button { push = .announce } label: {") && !link.contains("NavigationLink") && !link.contains("AnnounceScreen("))
        #expect(details.contains("        case .announce:\n            AnnounceScreen(threadId: threadId, context: context) { change in await posted(change) }"))
        #expect(link.contains("Text(GroupDetailsCopy.announce).modifier(GroupAnnounceLabelLook())"))
        #expect(link.contains(".textCase(nil)") && link.contains(".frame(minHeight: 44)") && link.contains(".accessibilityIdentifier(\"details.announce\")"))
        let look = Self.section(of: details, from: "private struct GroupAnnounceLabelLook: ViewModifier {", to: "struct FaceAvatar: View {")
        #expect(look.contains("if scheme == .light {") && look.contains("} else {\n            content\n        }"))
        for token in [".font(.subheadline.weight(.semibold))", ".foregroundStyle(EP.white)", ".padding(.horizontal, GroupDetailsLook.announceHorizontalPadding)",
                      ".frame(minWidth: GroupDetailsLook.announceMinWidth, minHeight: GroupDetailsLook.announceMinHeight)",
                      ".background(EP.green, in: RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))",
                      ".contentShape(RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))"] {
            #expect(look.contains(token), "\(token)")
        }
        for token in ["Button", "onTapGesture", "session", "navigator", "NavigationLink", "disabled", "task"] { #expect(!look.contains(token), "\(token)") }
    }

    @Test(.enabled(if: GroupDetailsLookTests.appSources != nil)) func backAnnouncementsMembersAndTheLoadingErrorRefreshPathsAreUntouchedAndNothingIsAddedToMatchTheMock() {
        let details = Self.source("GroupDetailsScreen.swift")
        for token in [".navigationTitle(details?.title ?? GroupDetailsCopy.detailsTitle(kind: kind))", ".navigationBarTitleDisplayMode(.inline)", ".refreshable { await load() }",
                      "ContentUnavailableView(\"Something went wrong\"", "ProgressView()", "if let target = GroupRecords.jumpTarget(record.jump) {",
                      "ForEach(Array(details.members.enumerated()), id: \\.offset) { index, member in", "FaceAvatar(face: member.face, size: 30)", ".frame(maxWidth: .infinity, minHeight: 61, alignment: .leading)", "Text(member.label.trimmingCharacters(in: .whitespacesAndNewlines)).fontWeight(.semibold)", "Text(member.me ? GroupDetailsCopy.you : GroupDetailsCopy.coach).font(.caption).foregroundStyle(SagePaint.secondaryText)",
                      "Text(GroupMembers.heading(details)).accessibilityIdentifier(\"details.members.heading\")", "if let footer = GroupMembers.footer(details) {",
                      "Text(GroupDetailsCopy.noAnnouncements).epText(.secondary).accessibilityIdentifier(\"details.noAnnouncements\")"] {
            #expect(details.contains(token), "\(token)")
        }
        for token in ["navigationBarBackButtonHidden", "\"Edit\"", "can.edit", "Photos", "topBarLeading", "bottomBar"] { #expect(!details.contains(token), "\(token)") }
        #expect(details.components(separatedBy: ".toolbar {").count - 1 == 1 && details.components(separatedBy: "ToolbarItem(").count - 1 == 4 && details.contains("ToolbarItem(placement: .principal)") && details.components(separatedBy: "ToolbarItem(placement: .topBarTrailing)").count - 1 == 3 && details.contains("#if compiler(>=6.2)") && details.components(separatedBy: ".accessibilityIdentifier(\"details.edit\")").count - 1 == 3, "the toolbar holds the subtitle title in the principal slot and the single capability-gated Edit entry in three compiler branches")
        let content = Self.section(of: details, from: "    private func content(", to: "    @ViewBuilder private func fact(")
        #expect(content.components(separatedBy: "Section {").count - 1 == 4 && content.components(separatedBy: "List {").count - 1 == 1)
    }

    @Test(.enabled(if: GroupDetailsLookTests.appSources != nil)) func onlyGroupDetailsUsesTheLookAndSettingsDirectAndTheSharedShellAreUntouched() {
        #expect(Self.filesContaining("GroupDetailsLook") == ["GroupDetailsScreen.swift"])
        #expect(Self.filesContaining("GroupAnnounceLabelLook") == ["GroupDetailsScreen.swift"])
        let inbox = Self.source("InboxScreens.swift")
        #expect(!inbox.isEmpty && !inbox.contains("GroupDetailsLook") && !inbox.contains("FactLayout"))
        #expect(inbox.contains("private struct GroupSettingsScreen: View {") && inbox.contains("private struct PostingScreen: View {"))
    }
}
