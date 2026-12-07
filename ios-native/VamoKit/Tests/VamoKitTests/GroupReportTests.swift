import Foundation
import Testing
@testable import VamoKit

struct GroupReportTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func error(_ status: Int, _ code: String) -> APIError { APIError(code: code, message: "m", status: status) }

    @Test func theReasonsAreTheContractWireValuesWithTheR6LabelsInOrder() throws {
        #expect(GroupReportReason.allCases == [.spam, .harassment, .other])
        #expect(GroupReportReason.allCases.map(\.rawValue) == ["spam", "harassment", "other"])
        #expect(GroupReportReason.allCases.map(\.label) == ["Spam", "Harassment", "Something else"])
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(GroupReportInput(threadId: "t1", reason: .other))) as? [String: String]
        #expect(body == ["threadId": "t1", "reason": "other"])
    }

    @Test func theCopyIsTheApprovedSet() {
        #expect(GroupReportCopy.row == "Report" && GroupReportCopy.title == "Report")
        #expect(GroupReportCopy.confirmTitle == "Send report?" && GroupReportCopy.confirmButton == "Report" && GroupReportCopy.back == "Back")
        #expect(GroupReportCopy.confirmMessage == "This sends a report about this group for review. It won’t block anyone.")
        #expect(GroupReportCopy.saved == "Report saved.")
        #expect(GroupReportCopy.retryable == "Couldn’t send the report. Try again.")
        #expect(GroupReportCopy.definite == "Couldn’t send the report.")
        #expect(GroupReportCopy.unknown == "We couldn’t confirm whether the report was sent.")
        #expect(!GroupReportCopy.definite.contains("Try again") && !GroupReportCopy.unknown.lowercased().contains("failed"))
    }

    @Test func theResultDecodesStrictlyAndTheCommandIsTheGroupCommand() throws {
        let ok = try JSONDecoder().decode(GroupReportResult.self, from: Data(#"{"reported":true,"alreadyReported":true}"#.utf8))
        #expect(ok == GroupReportResult(reported: true, alreadyReported: true))
        #expect(throws: Error.self) { try JSONDecoder().decode(GroupReportResult.self, from: Data(#"{"reported":true}"#.utf8)) }
        #expect(throws: Error.self) { try JSONDecoder().decode(GroupReportResult.self, from: Data(#"{"alreadyReported":false}"#.utf8)) }
        #expect(Command<GroupReportInput, GroupReportResult>.messagesReportGroup.name == "messages.reportGroup")
        #expect(Command<ThreadActionInput, ThreadReportResult>.messagesReport.name == "messages.report")
    }

    @Test func theOutcomeClassifierMapsOnlyTheDefiniteEnvelopesAndEverythingElseIsUnknown() {
        #expect(GroupReport.outcome(of: GroupReportResult(reported: true, alreadyReported: false)) == .saved)
        #expect(GroupReport.outcome(of: GroupReportResult(reported: true, alreadyReported: true)) == .saved)
        #expect(GroupReport.outcome(of: GroupReportResult(reported: false, alreadyReported: false)) == .unknown)
        #expect(GroupReport.outcome(of: Self.error(429, "rate_limited")) == .retryable)
        for (status, code) in [(400, "bad_request"), (403, "forbidden"), (404, "not_found")] { #expect(GroupReport.outcome(of: Self.error(status, code)) == .definite, "\\(status)") }
        #expect(GroupReport.outcome(of: Self.error(401, "unauthorized")) == .unauthorized)
        for (status, code) in [(0, "network"), (0, "decoding"), (200, "decoding"), (500, "internal"), (502, "internal"), (503, "unavailable"), (500, "not_found"), (429, "internal"), (404, "internal"), (403, "bad_request"), (400, "forbidden")] {
            #expect(GroupReport.outcome(of: Self.error(status, code)) == .unknown, "\\(status) \\(code)")
        }
        #expect(GroupReport.outcome(of: APIError.superseded) == .superseded && GroupReportOutcome.superseded.message == nil && !GroupReportOutcome.superseded.isFailure && GroupReport.failure(.superseded) == nil)
        #expect(GroupReportOutcome.retryable.message == GroupReportCopy.retryable && GroupReportOutcome.definite.message == GroupReportCopy.definite && GroupReportOutcome.unknown.message == GroupReportCopy.unknown)
        #expect(GroupReportOutcome.saved.isFailure == false && GroupReportOutcome.definite.losesEligibility && !GroupReportOutcome.retryable.losesEligibility && !GroupReportOutcome.unknown.losesEligibility)
        #expect(GroupReport.failure(.saved) == nil && GroupReport.failure(.unauthorized) == nil && GroupReport.failure(.definite)?.message == GroupReportCopy.definite)
    }

    @Test func theFlagIsAnOptionalCallerFlagOnTheMembersPayloadAndMissingMeansNo() throws {
        func decode(_ json: String) throws -> GroupMembership { try JSONDecoder().decode(GroupMembership.self, from: Data(json.utf8)) }
        #expect(try decode(#"{"members":[],"canReportGroup":true}"#).canReportGroup == true)
        #expect(try decode(#"{"members":[],"canReportGroup":false}"#).canReportGroup == false)
        #expect(try decode(#"{"members":[]}"#).canReportGroup == nil)
        #expect(try decode(#"{"members":[],"canReportGroup":"yes"}"#).canReportGroup == nil)
        #expect(GroupReport.canReport(try decode(#"{"members":[],"canReportGroup":true}"#)))
        #expect(!GroupReport.canReport(try decode(#"{"members":[],"canReportGroup":false}"#)))
        #expect(!GroupReport.canReport(try decode(#"{"members":[]}"#)))
        #expect(!GroupReport.canReport(nil))
        #expect(!GroupReport.canReport(GroupMembership(showName: true, canLeave: true)))
        #expect(GroupReport.canReport(GroupMembership(canReportGroup: true)))
    }

    @Test func theFlowNeverDispatchesOnBackAndDispatchesOncePerConfirm() {
        var flow = GroupReportFlow()
        let none = flow.begin()
        #expect(none == nil)
        let first = flow.choose(.harassment)
        #expect(first && flow.confirming == .harassment)
        flow.back()
        let afterBack = flow.begin()
        #expect(flow.confirming == nil && afterBack == nil)
        let a = flow.choose(.spam)
        let b = flow.choose(.other)
        #expect(a && b && flow.confirming == .other)
        let ticket = flow.begin()
        #expect(ticket?.reason == .other && flow.isSending)
        let again = flow.begin()
        let chooseWhileSending = flow.choose(.spam)
        #expect(again == nil && !chooseWhileSending && flow.isSending)
        flow.back()
        #expect(flow.isSending)
        let wrong = flow.finish(id: (ticket?.id ?? 0) + 1)
        #expect(!wrong && flow.isSending)
        let right = flow.finish(id: ticket?.id ?? -1)
        #expect(right && !flow.isSending)
        let twice = flow.finish(id: ticket?.id ?? -1)
        #expect(!twice)
        let c = flow.choose(.spam)
        #expect(c)
        let next = flow.begin()
        #expect((next?.id ?? 0) > (ticket?.id ?? 0))
        flow.reset()
        let late = flow.finish(id: next?.id ?? -1)
        #expect(!flow.isSending && flow.confirming == nil && !late)
    }

    @Test func aNonButtonDismissalClearsAnUnsubmittedIntentButNeverASendingOne() {
        var flow = GroupReportFlow()
        _ = flow.choose(.spam)
        flow.dismissed()
        let afterDismiss = flow.begin()
        #expect(flow.confirming == nil && afterDismiss == nil)
        _ = flow.choose(.harassment)
        let ticket = flow.begin()
        flow.dismissed()
        #expect(flow.isSending && ticket != nil)
        let live = GroupReportLive()
        #expect(!live.isLive(1))
        live.start(1)
        #expect(live.isLive(1) && !live.isLive(2))
        live.end()
        #expect(!live.isLive(1))
    }

    @Test(.enabled(if: !GroupReportTests.source("InboxScreens.swift").isEmpty)) func theReportRowSitsBetweenShowNameAndLeaveShowsOnlyOnTheFlagAndDoesNotTouchDirect() {
        let inbox = Self.source("InboxScreens.swift")
        let rows = Self.section(of: inbox, from: "@ViewBuilder private var memberRows: some View {", to: "@ViewBuilder private var recoveryRows: some View {")
        #expect(!rows.isEmpty)
        let toggle = rows.range(of: "group.settings.showName")?.lowerBound
        let report = rows.range(of: "if GroupReport.canReport(loaded) {")?.lowerBound
        let leave = rows.range(of: "group.settings.leave\")")?.lowerBound
        #expect(toggle != nil && report != nil && leave != nil && toggle! < report! && report! < leave!)
        #expect(rows.contains("Button { push = .report(context()) } label: {") && rows.contains("Text(GroupReportCopy.row).epText(.destructive)") && rows.contains(".accessibilityIdentifier(\"group.settings.report\")"))
        #expect(rows.components(separatedBy: "GroupReport.canReport(").count - 1 == 1)
        #expect(!inbox.contains("thread.coach == false && GroupReport") && !inbox.contains("canReportGroup") && !inbox.contains("GroupReport.canReport(thread"))
        let direct = Self.section(of: inbox, from: "private func runAction(_ id: Int?) async {", to: "private func ")
        #expect(direct.contains("case .report: _ = try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId))") && !direct.contains("messagesReportGroup"))
        #expect(!inbox.contains("messagesReportGroup") && inbox.components(separatedBy: ".messagesReport,").count - 1 == 1)
        #expect(!Self.source("GroupReportScreen.swift").contains("messagesReport") && Self.source("GroupReportScreen.swift").contains("GroupReport.submit("))
    }

    @Test(.enabled(if: !GroupReportTests.source("GroupReportScreen.swift").isEmpty)) func theReportScreenKeepsTheContractGuardsAndNeverCallsTheBlockOrRefreshPaths() {
        let screen = Self.source("GroupReportScreen.swift")
        #expect(screen.contains("struct GroupReportScreen: View {") && !screen.contains("private struct GroupReportScreen"))
        #expect(screen.contains("ForEach(GroupReportReason.allCases, id: \\.self) { reason in") && screen.contains("Text(reason.label)"))
        #expect(screen.contains(".confirmationDialog(GroupReportCopy.confirmTitle") && screen.contains("Button(GroupReportCopy.confirmButton, role: .destructive) {\n                let intended = context()\n                guard opened.accepts(intended), let ticket = flow.begin(), ticket.reason == reason else { return }\n                Task { await send(ticket, intended: intended) }\n            }") && screen.contains("Button(GroupReportCopy.back, role: .cancel) { flow.back() }") && screen.contains("Text(GroupReportCopy.confirmMessage)"))
        #expect(screen.contains("GroupReport.submit(session.api, threadId: threadId, reason: ticket.reason, stillCurrent: bound)") && screen.contains("let bound = GroupReport.stillCurrent(live: live, id: ticket.id, intended: intended, current: context)") && screen.contains("live.start(ticket.id)") && screen.contains("guard live.isLive(ticket.id), flow.finish(id: ticket.id), !Task.isCancelled, intended.accepts(context()) else { return }"))
        #expect(!screen.contains("session.api.run(") && !screen.contains("runOnce") && !screen.contains("api.run"))
        #expect(screen.contains(".onDisappear {\n            live.end()\n            asking = nil\n            flow.reset()\n        }") && screen.contains("set: { if !$0 { asking = nil; Task { @MainActor in flow.dismissed() } } }") && screen.contains(".onChange(of: context()) { _, _ in\n            live.end()") && screen.contains("case .superseded:\n            break"))
        #expect(screen.contains("guard flow.finish(id: ticket.id), !Task.isCancelled, intended.accepts(context()) else { return }"))
        #expect(screen.contains("toasts.success(GroupReportCopy.saved)") && screen.contains("GroupReport.failure(submission.outcome)"))
        #expect(!screen.contains("session.dataChanged()") && !screen.contains("reconcile") && !screen.contains("messagesBlock") && !screen.contains("messagesLeave") && !screen.contains("messagesReport,"))
        #expect(screen.contains("case .unauthorized:") && screen.contains("session.handle(failure)"))
        #expect(screen.contains("case .definite:") && screen.contains("await lost()"))
    }

    @Test(.enabled(if: !GroupReportTests.source("InboxScreens.swift").isEmpty)) func theGroupSettingsPushAndTheExistingRowsAreUnchanged() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("private enum GroupSettingsPush: Hashable {\n    case notifications\n    case posting(GroupContext)\n    case addPeople\n    case report(GroupContext)\n}"))
        #expect(inbox.contains("case .report(let opened):\n            GroupReportScreen(threadId: threadId, opened: opened, context: context, lost: { await loadMembership() })") && !inbox.contains("struct GroupReportScreen"))
        #expect(inbox.components(separatedBy: "GroupSettingsShell(").count - 1 == 3)
        #expect(inbox.contains("Button(role: .destructive) { leaveIntent = context() } label: {") && inbox.contains("group.settings.showName") && inbox.contains("group.settings.leaveNote"))
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
    }
}
