import Foundation
import Testing
@testable import VamoKit

struct AdultGroupAdminViewsWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("AdultGroupAdminViews.swift").path) ? candidate : nil
    }()

    private static func source() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("AdultGroupAdminViews.swift"), encoding: .utf8)) ?? ""
    }

    private static func tail(of text: String, from start: String) -> String {
        guard let from = text.range(of: start) else { return "" }
        return String(text[from.lowerBound...])
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func theDetailsBodyShowsAdminOnTheCreatorRowAndOnlyRenameForTheAdmin() {
        let view = Self.source()
        let details = Self.section(of: view, from: "struct AdultGroupDetailsBody: View {", to: "private extension AdultGroupAdminFlow.Action {")
        #expect(!details.isEmpty)
        #expect(Self.section(of: view, from: "private struct AdultGroupMemberRow: View {", to: "private struct AdultGroupBannerRow: View {").contains("if member.admin {\n                Text(AdultGroupCopy.admin)"))
        #expect(details.contains("if state.canRename {") && details.contains("ForEach(state.members) { member in\n                AdultGroupMemberRow(member: member)\n            }"), "members keep the server order")
        #expect(!details.contains("remove") && !details.contains("Remove") && !details.contains("leave") && !details.contains("add("), "Details only renames")
        #expect(!view.contains(".sorted") && !view.contains(".sort("))
        let rows = Self.section(of: view, from: "private struct AdultGroupMemberRow: View {", to: "struct AdultGroupAddPeopleScreen: View {")
        #expect(!rows.contains("userId"), "a member row never carries or maps a user id")
        #expect(details.contains("actions.rename(") && details.contains("flow.finish(ticket, outcome, current: state.threadId)"))
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func theRenameEditorHasOneStablePresenterOnTheRenameButtonAndNoneOnTheRows() {
        let view = Self.source()
        let details = Self.section(of: view, from: "struct AdultGroupDetailsBody: View {", to: "private extension AdultGroupAdminFlow.Action {")
        #expect(view.components(separatedBy: ".sheet(").count - 1 == 1, "the whole file has exactly one sheet, so one binding has one presenter")
        #expect(details.contains("    var body: some View {\n        Section {\n            if state.canRename {\n                Button { draft = state.title; renaming = true }"))
        #expect(details.contains(".accessibilityIdentifier(\"group.rename\")\n                    .id(state.threadId)\n                    .sheet(isPresented: $renaming) {"), "the sheet is chained on the Rename button itself, not on a container")
        #expect(!details.contains("Group {"), "no Group wrapper whose modifiers would be applied to every row")
        let afterRows = Self.section(of: details, from: "        } header: {", to: "    private func rename() async {")
        #expect(!afterRows.contains(".sheet(") && !afterRows.contains(".id(") && !afterRows.contains(".disabled("), "no presentation, identity or disabled modifier after the section content")
        #expect(details.contains("Button { draft = state.title; renaming = true }") && details.contains(".disabled(flow.isBusy)"), "the draft starts from the current title and the opener is off while a write is in flight")
        #expect(details.contains("} cancel: { renaming = false }") && !Self.section(of: details, from: "} cancel: {", to: "            }\n            ForEach").contains("actions."), "Cancel only closes the editor")
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func leaveAlwaysAsksFirstAndCancelCallsNothing() {
        let view = Self.source()
        let leave = Self.section(of: view, from: "struct AdultGroupLeaveSection: View {", to: "struct AdultGroupAddPeopleScreen: View {")
        #expect(leave.contains("Button(role: .destructive) { confirmingLeave = true }"))
        #expect(leave.contains("onBack: { confirmingLeave = false }") && leave.contains("backLabel: AdultGroupAdminCopy.cancel"), "Cancel does nothing, so membership and the Admin role stay as they were")
        #expect(leave.components(separatedBy: "actions.leave()").count - 1 == 1 && leave.contains("actionLabel: AdultGroupCopy.leaveGroup") && leave.contains("onAction: { Task { await leave() } }"))
        #expect(leave.contains("if state.showsLeave {") && leave.contains("AdultGroupAdminCopy.leaveMessage(isAdmin: state.isAdmin)") && leave.contains("case .left: onLeft()"))
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func theSettingsAdminSectionOffersAddAndConfirmedRemoveAndTheAdmissionsSwitchOnlyAffectsAdd() {
        let view = Self.source()
        let settings = Self.section(of: view, from: "struct AdultGroupSettingsAdminSection: View {", to: "struct AdultGroupPostingSection: View {")
        #expect(!settings.isEmpty && settings.contains("if state.isAdmin {"))
        #expect(settings.contains(".disabled(!state.canAdd || flow.isBusy)") && settings.contains("if state.admissionsAvailable == false { Text(AdultGroupCopy.addUnavailable)"))
        #expect(settings.contains("let removable = state.members.filter { state.canRemove($0) }") && settings.contains("ForEach(removable) { member in"))
        #expect(settings.contains("Button(role: .destructive) { removing = member } label: { Text(AdultGroupAdminCopy.remove).foregroundStyle(SagePaint.destructive) }"), "the row button only asks")
        #expect(settings.components(separatedBy: "actions.remove(member.ref)").count - 1 == 1 && settings.contains("actionLabel: AdultGroupAdminCopy.remove") && settings.contains("onAction: { Task { await remove(member) } }"))
        #expect(settings.contains("onBack: { removing = nil }") && settings.contains("backLabel: AdultGroupAdminCopy.cancel"), "Cancel removes nobody")
        #expect(!settings.contains("canLeave") && !settings.contains("showsLeave") && !settings.contains("actions.leave") && !settings.contains("actions.setPosting"))
        let posting = Self.section(of: view, from: "struct AdultGroupPostingSection: View {", to: "struct AdultGroupLeaveSection: View {")
        #expect(posting.contains("ForEach(AdultGroupPosting.allCases, id: \\.self) { Text($0.label).tag($0) }") && posting.contains("Binding(get: { state.posting }") && posting.contains(".disabled(!state.canSetPosting || flow.isBusy)"))
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func theAddPeopleScreenLoadsCandidatesSelectsUpToTheSlotsAndNeverReplaysByItself() {
        let view = Self.source()
        let add = Self.tail(of: view, from: "struct AdultGroupAddPeopleScreen: View {")
        #expect(add.contains("AdultGroupPickerSelection(limit: state.admissionsSlots)") && add.contains("actions.candidates()") && add.contains("actions.add(selection.ids)"))
        #expect(add.contains(".disabled(flow.isBusy || (!selection.contains(person.userId) && selection.isFull))") && add.contains(".disabled(selection.isEmpty || flow.isBusy)"))
        #expect(add.contains("AdultGroupCopy.empty") && add.contains("AdultGroupCopy.retry") && add.contains("AdultGroupCopy.selected(selection.count)"))
        #expect(add.contains("if case .done = outcome { dismiss() }"), "the screen only closes on a definite success")
        for token in ["Task.sleep", "while ", "repeat", "DispatchQueue", ".onAppear"] { #expect(!view.contains(token), "\(token)") }
        #expect(view.components(separatedBy: "actions.add(").count - 1 == 1 && view.components(separatedBy: "actions.remove(").count - 1 == 1 && view.components(separatedBy: "actions.rename(").count - 1 == 1)
    }

    @Test(.enabled(if: AdultGroupAdminViewsWiringTests.appSources != nil)) func theViewsTouchNoSharedHookAndShowOneBannerPerFlow() {
        let view = Self.source()
        for shared in ["ChatList", "InboxScreens", "GroupDetailsScreen", "GroupSettingsScreen", "SessionStore", "Navigator"] { #expect(!view.contains(shared), "\(shared)") }
        #expect(view.components(separatedBy: "AdultGroupBannerRow(banner: banner)").count - 1 >= 3)
        #expect(view.contains(".id(state.threadId)"), "state is rebuilt for another thread, so an old answer cannot touch the new one")
    }
}
