import Foundation
import Testing
@testable import VamoKit

struct ChatUpdateActionTests {
    private func decode(_ json: String) throws -> ChatMessage { try VamoJSON.decoder().decode(ChatMessage.self, from: Data(json.utf8)) }

    private func row(kind: String = "system", update: String) -> String {
        #"{"id":"m1","senderName":"","body":"I sent a reminder.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"\#(kind)","update":\#(update)}"#
    }

    @Test func aTypedSystemUpdateKeepsItsSupportedActionExactlyAsTheServerSentIt() throws {
        let message = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(message.updateAction == UpdateAction(label: "View payment", path: "/money"))
        #expect(ChatRowCopy.actionLink(message) == .money(month: nil))
    }

    @Test func noActionMeansNoLinkAndAnActionNeverComesFromTheBodyOrATextRow() throws {
        #expect(try decode(row(update: #"{"kind":"booking_moved","title":"Lesson moved","action":null}"#)).updateAction == nil)
        #expect(try decode(row(update: #"{"kind":"booking_moved","title":"Lesson moved"}"#)).updateAction == nil)
        let onText = try decode(row(kind: "text", update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(onText.updateAction == nil && ChatRowCopy.actionLink(onText) == nil)
        let plain = try decode(#"{"id":"m2","senderName":"","body":"Maya booked. View payment /money","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system"}"#)
        #expect(plain.updateAction == nil && ChatRowCopy.actionLink(plain) == nil)
    }

    @Test func anUnusableActionIsDroppedWholeNeverRepaired() throws {
        for action in [#"{"label":"","path":"/money"}"#, #"{"label":"  ","path":"/money"}"#, #"{"label":"View payment","path":""}"#, #"{"label":"View payment"}"#, #"{"path":"/money"}"#,
                       #"{"label":"View payment","path":"money"}"#, #"{"label":"View payment","path":"//evil.example/money"}"#, #"{"label":"View payment","path":"https://evil.example/money"}"#,
                       #"{"label":"View payment","path":"/mo ney"}"#, #"{"label":5,"path":true}"#, #""x""#] {
            let message = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":\#(action)}"#))
            #expect(message.updateAction == nil, "\(action)")
        }
        let noTitle = try decode(row(update: #"{"kind":"payment_remind","title":"  ","action":{"label":"View payment","path":"/money"}}"#))
        #expect(noTitle.updateAction == nil)
        let noKind = try decode(row(update: #"{"kind":"","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(noKind.updateAction == nil)
    }

    private func typed(kind: String, label: String, path: String, systemKind: String = "system") -> ChatMessage {
        ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: systemKind, updateKind: kind, updateTitle: "Payment", updateAction: UpdateAction(label: label, path: path))
    }

    @Test func onlyThePaymentReminderViewPaymentActionToTheExactMoneyPathOpensAndItOpensTheExistingMoneyLink() {
        #expect(ChatRowCopy.actionLink(typed(kind: "payment_remind", label: "View payment", path: "/money")) == .money(month: nil))
        #expect(AppLink.money(month: nil).path == "/money" && AppLink.parse("/money") == .money(month: nil))
        #expect(ChatRowCopy.paymentRemindKind == "payment_remind" && ChatRowCopy.viewPaymentLabel == "View payment" && ChatRowCopy.viewPaymentPath == "/money")
    }

    @Test func everyOtherKindLabelPathQueryFragmentOrRowTypeShowsNoButton() {
        for (kind, label, path) in [("booking_moved", "View payment", "/money"), ("payment_sent", "View payment", "/money"), ("payment_remind", "Pay now", "/money"), ("payment_remind", "view payment", "/money"),
                                    ("payment_remind", "View payment", "/money?month=2026-11"), ("payment_remind", "View payment", "/money#how"), ("payment_remind", "View payment", "/money/"),
                                    ("payment_remind", "View payment", "/messages"), ("payment_remind", "View payment", "/payments"), ("payment_remind", "View payment", "/definitely/not/a/native/route")] {
            #expect(ChatRowCopy.actionLink(typed(kind: kind, label: label, path: path)) == nil, "\(kind) \(label) \(path)")
        }
        #expect(ChatRowCopy.actionLink(typed(kind: "payment_remind", label: "View payment", path: "/money", systemKind: "text")) == nil)
        let untyped = ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: "system", updateAction: UpdateAction(label: "View payment", path: "/money"))
        #expect(ChatRowCopy.actionLink(untyped) == nil)
        let legacy = ChatMessage(id: "m", senderName: "", body: "Maya booked.", createdAt: Date(), mine: false, kind: "system")
        #expect(ChatRowCopy.actionLink(legacy) == nil)
    }

    @Test func theActionNeverChangesGroupingCountsOrKeys() {
        func typed(_ id: String, _ at: Date, action: UpdateAction?) -> ChatMessage {
            ChatMessage(id: id, senderName: "", body: "b", createdAt: at, mine: false, kind: "system", updateKind: "payment_remind", updateTitle: "Payment", updateAction: action)
        }
        let calendar = ChatMessageTime.calendar(TimeZone(identifier: "America/Los_Angeles")!)
        let start = Date(timeIntervalSince1970: 1_796_400_000)
        let withAction = [typed("a", start, action: UpdateAction(label: "View payment", path: "/money")), typed("b", start.addingTimeInterval(60), action: nil)]
        let without = [typed("a", start, action: nil), typed("b", start.addingTimeInterval(60), action: nil)]
        let cut = UpdateRuns.Cut(older: false, newer: false)
        #expect(UpdateRuns.group(withAction, calendar: calendar, cut: cut).map(\.id) == UpdateRuns.group(without, calendar: calendar, cut: cut).map(\.id))
    }

    private static let inbox: String = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent("InboxScreens.swift")
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }()

    @Test(.enabled(if: !ChatUpdateActionTests.inbox.isEmpty)) func theSystemLineShowsOneExistingNavigatorActionBetweenTheBodyAndTheTimeAndNothingElseChanged() {
        let inbox = Self.inbox
        let start = inbox.range(of: "    private func directSystemLine(_ message: ChatMessage) -> some View {")
        let end = inbox.range(of: "    private func directBubble(_ message: ChatMessage, threadKind: String) -> some View {")
        #expect(start != nil && end != nil)
        guard let start, let end, start.lowerBound < end.lowerBound else { return }
        let line = String(inbox[start.lowerBound..<end.lowerBound])
        let body = line.range(of: "Text(message.body)")?.lowerBound
        let button = line.range(of: "Button(action.label) { navigator.open(link, isProvider: session.account?.isProvider ?? false) }")?.lowerBound
        let time = line.range(of: "Text(ChatMessageTime.text(")?.lowerBound
        #expect(body != nil && button != nil && time != nil)
        if let body, let button, let time { #expect(body < button && button < time) }
        #expect(line.contains("if let action = message.updateAction, let link = ChatRowCopy.actionLink(message) {"))
        #expect(line.contains(".frame(minHeight: 44)") && line.contains(".accessibilityIdentifier(\"conversation.update.action\")") && line.contains(".accessibilityElement(children: .contain)"))
        #expect(!line.contains("session.api") && !line.contains("Task {") && !line.contains("Link(") && !line.contains("openURL"))
        #expect(inbox.components(separatedBy: "navigator.open(link, isProvider: session.account?.isProvider ?? false)").count - 1 == 1)
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 6)
        #expect(inbox.contains("if message.kind == \"text\" { directBubble(message, threadKind: threadKind) } else { directSystemLine(message) }"))
        #expect(inbox.contains("if open { ForEach(run.messages) { directSystemLine($0) } }"))
        let navigator = (try? String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Vamoverse/Navigator.swift"), encoding: .utf8)) ?? ""
        #expect(navigator.contains("case .money(let month): MoneyScreen(isProvider: account.isProvider, month: month, host: .money(month: month))"))
        let root = navigator.components(separatedBy: "private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(!root.contains(".money") && root.contains("default: nil"))
        #expect(navigator.contains("paths[selected, default: []].append(link)"))
    }
}
