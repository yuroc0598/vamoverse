import Foundation
import Testing
@testable import VamoKit

private func typed(kind: String, label: String, path: String, systemKind: String = "system") -> ChatMessage {
    ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: systemKind, updateKind: kind, updateTitle: "Payment", updateAction: UpdateAction(label: label, path: path))
}

struct ChatUpdateActionTests {
    private func decode(_ json: String) throws -> ChatMessage { try VamoJSON.decoder().decode(ChatMessage.self, from: Data(json.utf8)) }

    private func row(kind: String = "system", update: String) -> String {
        #"{"id":"m1","senderName":"","body":"I sent a reminder.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"\#(kind)","update":\#(update)}"#
    }

    @Test func inviteKindDecodesWhenPresentAndStaysNilOtherwise() throws {
        let with = try decode(row(update: #"{"kind":"invite","title":"Invite","inviteKind":"camp","action":{"label":"View invite","path":"/events/ev1?option=o1"}}"#))
        #expect(with.updateInviteKind == "camp")
        let without = try decode(row(update: #"{"kind":"invite","title":"Invite","action":{"label":"View invite","path":"/events/ev1?option=o1"}}"#))
        #expect(without.updateInviteKind == nil)
    }

    @Test func aTypedSystemUpdateKeepsItsSupportedActionExactlyAsTheServerSentIt() throws {
        let message = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(message.updateAction == UpdateAction(label: "View payment", path: "/money"))
        #expect(ChatRowCopy.actionLink(message) == .money(month: nil))
    }

    @Test func everyWiredRecapPathAlsoResolvesInline() throws {
        let booking = try decode(row(update: #"{"kind":"booking_confirmed","title":"Booking","action":{"label":"View booking","path":"/sessions/ses1"}}"#))
        #expect(ChatRowCopy.actionLink(booking) == .manageSession(id: "ses1"))
        let lesson = try decode(row(update: #"{"kind":"booking_moved","title":"Lesson moved","action":{"label":"View lesson","path":"/s/ses2"}}"#))
        #expect(ChatRowCopy.actionLink(lesson) == .session(id: "ses2"))
        let invite = try decode(row(update: #"{"kind":"invite","title":"Invite","action":{"label":"View invite","path":"/crew"}}"#))
        #expect(ChatRowCopy.actionLink(invite) == .invite)
        let day = try decode(row(update: #"{"kind":"camp_plan","title":"Day plan","action":{"label":"Day plan","path":"/events/ev1/days/d2"}}"#))
        #expect(ChatRowCopy.actionLink(day) == .eventAttendance(eventId: "ev1", dayId: "d2"))
        let gone = try decode(row(update: #"{"kind":"camp_day_cancelled","title":"Camp day cancelled","action":{"label":"View day","path":"/events/ev1/days/d2"}}"#))
        #expect(ChatRowCopy.actionLink(gone) == .eventAttendance(eventId: "ev1", dayId: "d2"))
        let mine = try decode(row(update: #"{"kind":"camp_day_cancelled","title":"Camp day cancelled","action":{"label":"View day","path":"/r/reg1?day=d2"}}"#))
        #expect(ChatRowCopy.actionLink(mine, coachSide: false) == .registration(id: "reg1", token: nil, day: "d2"))
        #expect(ChatRowCopy.eventLink(path: "/r/reg1", coachSide: false) == .registration(id: "reg1", token: nil))
        #expect(ChatRowCopy.eventLink(path: "/r/", coachSide: false) == nil)
        let unwired = try decode(row(update: #"{"kind":"booking_moved","title":"Lesson moved","action":{"label":"OK","path":"/nowhere"}}"#))
        #expect(unwired.updateAction == UpdateAction(label: "OK", path: "/nowhere") && ChatRowCopy.actionLink(unwired) == nil)
    }

    @Test func aSecondActionDecodesOnInlineRowsBesideTheFirst() throws {
        let message = try decode(row(update: #"{"kind":"payment_sent","title":"Payment","action":{"label":"View payment","path":"/money"},"secondAction":{"label":"Check payment","path":"/money"}}"#))
        #expect(message.secondAction == UpdateAction(label: "Check payment", path: "/money"))
        #expect(ChatRowCopy.recapLink(message.secondAction!) == .money(month: nil))
        let plain = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(plain.secondAction == nil)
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
        for action in [#"{"label":"","path":"/money"}"#, #"{"label":"  ","path":"/money"}"#, #"{"path":"/money"}"#,
                       #"{"label":"View payment","path":"money"}"#, #"{"label":"View payment","path":"//evil.example/money"}"#, #"{"label":"View payment","path":"https://evil.example/money"}"#,
                       #"{"label":"View payment","path":"/mo ney"}"#, #"{"label":5,"path":true}"#, #""x""#] {
            let message = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":\#(action)}"#))
            #expect(message.updateAction == nil, "\(action)")
            #expect(message.updateKind == "payment_remind" && message.updateTitle == "Payment" && UpdateRuns.isTypedUpdate(message), "stays typed: \(action)")
        }
        let emptyPath = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":""}}"#))
        #expect(emptyPath.updateAction == nil, "empty path drops whole")
        let noPath = try decode(row(update: #"{"kind":"payment_remind","title":"Payment","action":{"label":"View payment"}}"#))
        #expect(noPath.updateAction == UpdateAction(label: "View payment", path: nil))
        #expect(ChatRowCopy.actionLink(noPath) == nil, "label-only renders no button")
        let noTitle = try decode(row(update: #"{"kind":"payment_remind","title":"  ","action":{"label":"View payment","path":"/money"}}"#))
        #expect(noTitle.updateAction == nil)
        let noKind = try decode(row(update: #"{"kind":"","title":"Payment","action":{"label":"View payment","path":"/money"}}"#))
        #expect(noKind.updateAction == nil)
    }

    @Test func addedWhitespaceInTheLabelOrPathIsRejectedNotTrimmedIntoAnAcceptedForm() throws {
        for (label, path) in [(" View payment", "/money"), ("View payment ", "/money"), ("View payment\n", "/money"), ("View payment", " /money"), ("View payment", "/money "), ("View payment", "\t/money"), ("View payment", "/money\n")] {
            let json = #"{"kind":"payment_remind","title":"Payment","action":{"label":"\#(label)","path":"\#(path)"}}"#.replacingOccurrences(of: "\n", with: "\\n").replacingOccurrences(of: "\t", with: "\\t")
            let message = try decode(row(update: json))
            #expect(message.updateAction == nil && ChatRowCopy.actionLink(message) == nil, "\(label.debugDescription) \(path.debugDescription)")
            #expect(UpdateRuns.isTypedUpdate(message))
        }
        #expect(UpdateAction.make(kind: "payment_remind", title: "Payment", label: "View payment", path: "/money") == UpdateAction(label: "View payment", path: "/money"))
        #expect(UpdateAction.make(kind: "payment_remind", title: "Payment", label: " View payment", path: "/money") == nil)
        #expect(UpdateAction.make(kind: "payment_remind", title: "Payment", label: "View payment", path: "/money ") == nil)
    }

    @Test func aMalformedActionNeverDiscardsTheTypedUpdateOrChangesGroupingOrCounts() throws {
        let malformed = [#""action":"nope""#, #""action":5"#, #""action":[1,2]"#, #""action":{"label":5,"path":["/money"]}"#, #""action":{"label":{"x":1},"path":null}"#, #""action":{}"#]
        func typedRow(id: String, at: String, action: String) throws -> ChatMessage {
            try decode(#"{"id":"\#(id)","senderName":"","body":"b","createdAt":"\#(at)","mine":false,"kind":"system","update":{"kind":"payment_remind","title":"Payment",\#(action)}}"#)
        }
        let calendar = ChatMessageTime.calendar(TimeZone(identifier: "America/Los_Angeles")!)
        let cut = UpdateRuns.Cut(older: false, newer: false)
        let clean = try [typedRow(id: "a", at: "2026-12-04T18:00:00Z", action: #""action":null"#), typedRow(id: "b", at: "2026-12-04T19:00:00Z", action: #""action":null"#)]
        for action in malformed {
            let first = try typedRow(id: "a", at: "2026-12-04T18:00:00Z", action: action)
            let second = try typedRow(id: "b", at: "2026-12-04T19:00:00Z", action: action)
            #expect(first.updateKind == "payment_remind" && first.updateTitle == "Payment" && first.updateAction == nil && UpdateRuns.isTypedUpdate(first), "\(action)")
            #expect(UpdateRuns.group([first, second], calendar: calendar, cut: cut).map(\.id) == UpdateRuns.group(clean, calendar: calendar, cut: cut).map(\.id), "\(action)")
        }
    }

    @Test func onlyThePaymentReminderViewPaymentActionToTheExactMoneyPathOpensAndItOpensTheExistingMoneyLink() {
        #expect(ChatRowCopy.actionLink(typed(kind: "payment_remind", label: "View payment", path: "/money")) == .money(month: nil))
        #expect(AppLink.money(month: nil).path == "/money" && AppLink.parse("/money") == .money(month: nil))
        #expect(ChatRowCopy.paymentRemindKind == "payment_remind" && ChatRowCopy.viewPaymentLabel == "View payment" && ChatRowCopy.viewPaymentPath == "/money")
    }

    @Test func onlyTheExactPaymentReminderActionOpensMoneyAndOtherPaymentPathsKeepTheShippedMoneyRoute() {
        for (kind, label, path) in [("booking_moved", "View payment", "/money"), ("payment_sent", "View payment", "/money"), ("payment_remind", "Pay now", "/money"), ("payment_remind", "view payment", "/money")] {
            #expect(ChatRowCopy.actionLink(typed(kind: kind, label: label, path: path)) == .money(month: nil), "shipped routing: \(kind) \(label) \(path)")
        }
        for (kind, label, path) in [("payment_remind", "View payment", "/money?month=2026-11"), ("payment_remind", "View payment", "/money#how"), ("payment_remind", "View payment", "/money/"),
                                    ("payment_remind", "View payment", "/messages"), ("payment_remind", "View payment", "/payments"), ("payment_remind", "View payment", "/definitely/not/a/native/route")] {
            #expect(ChatRowCopy.actionLink(typed(kind: kind, label: label, path: path)) == nil, "\(kind) \(label) \(path)")
        }
        #expect(ChatRowCopy.actionLink(typed(kind: "payment_remind", label: "View payment", path: "/money", systemKind: "text")) == .money(month: nil), "shipped routing")
        let untyped = ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: "system", updateAction: UpdateAction(label: "View payment", path: "/money"))
        #expect(ChatRowCopy.actionLink(untyped) == .money(month: nil), "shipped routing")
        let legacy = ChatMessage(id: "m", senderName: "", body: "Maya booked.", createdAt: Date(), mine: false, kind: "system")
        #expect(ChatRowCopy.actionLink(legacy) == nil)
    }

    private let opening = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1)

    private func payment(_ id: String = "m", path: String = "/money") -> ChatMessage {
        ChatMessage(id: id, senderName: "", body: "b", createdAt: Date(), mine: false, kind: "system", updateKind: "payment_remind", updateTitle: "Payment", updateAction: UpdateAction(label: "View payment", path: path))
    }

    private func tap(_ messages: [ChatMessage], id: String = "m", kind: String = "direct", rendered: GroupContext? = nil, loaded: GroupContext? = nil, current: GroupContext? = nil, ok: Bool = true) -> AppLink? {
        ChatRowCopy.tapLink(messageId: id, expecting: .money(month: nil), in: messages, threadKind: kind, rendered: rendered ?? opening, loaded: loaded ?? opening, current: current ?? opening, readSucceeded: ok)
    }

    @Test func theTapOpensMoneyOnlyForTheSameConfirmedViewerThreadAndAcceptedReadWhileTheSameRowAndActionRemain() {
        #expect(tap([payment()]) == .money(month: nil))
        #expect(tap([payment()], kind: "pair") == .money(month: nil))
        #expect(tap([payment()], kind: "group") == .money(month: nil))
        #expect(tap([payment()], kind: "offering") == .money(month: nil))
        #expect(tap([payment()], kind: "event") == .money(month: nil))
        #expect(tap([payment()], ok: false) == nil)
        for kind in ["mystery", ""] { #expect(tap([payment()], kind: kind) == nil, "\(kind)") }
        for other in [GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 1), GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 1),
                      GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2), GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1)] {
            #expect(tap([payment()], current: other) == nil)
            #expect(tap([payment()], rendered: other) == nil)
            #expect(tap([payment()], loaded: other) == nil)
        }
        #expect(ChatRowCopy.tapLink(messageId: "m", expecting: .money(month: nil), in: [payment()], threadKind: "direct", rendered: nil, loaded: opening, current: opening, readSucceeded: true) == nil)
        #expect(ChatRowCopy.tapLink(messageId: "m", expecting: .money(month: nil), in: [payment()], threadKind: "direct", rendered: opening, loaded: nil, current: opening, readSucceeded: true) == nil)
    }

    @Test func aStaleRowKeepsTheShippedMoneyRouteWhileALostActionOpensNothing() {
        #expect(tap([], id: "m") == nil)
        #expect(tap([payment("other")], id: "m") == nil)
        #expect(tap([payment(path: "/money?month=2026-11")]) == nil)
        let changedKind = ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: "system", updateKind: "payment_sent", updateTitle: "Payment", updateAction: UpdateAction(label: "View payment", path: "/money"))
        #expect(tap([changedKind]) == .money(month: nil), "shipped routing")
        let noAction = ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: false, kind: "system", updateKind: "payment_remind", updateTitle: "Payment")
        #expect(tap([noAction]) == nil)
        #expect(ChatRowCopy.tapLink(messageId: "m", expecting: .messages, in: [payment()], threadKind: "direct", rendered: opening, loaded: opening, current: opening, readSucceeded: true) == nil)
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
        let body = line.range(of: "Text(viewerLine(message, viewerId: viewerId))")?.lowerBound
        let button = line.range(of: "Button { activateUpdate(message.id, expecting: link, rendered: rendered) }")?.lowerBound
        let time = line.range(of: "updateTimeNote(message)")?.lowerBound
        #expect(body != nil && button != nil && time != nil)
        if let body, let button, let time { #expect(body < button) }
        #expect(line.components(separatedBy: "Button { activateUpdate(message.id, expecting: link, rendered: rendered) }").dropFirst().first?.contains("updateTimeNote(message)") == true)
        #expect(line.contains("let link = !message.mine ? ChatRowCopy.actionLink(message, coachSide: coachSide) : nil"))
        #expect(line.contains(".frame(maxWidth: .infinity, minHeight: 44)") && line.contains(".accessibilityIdentifier(\"conversation.update.action\")") && line.contains(".accessibilityElement(children: .contain)"))
        #expect(!line.contains("session.api") && !line.contains("Task {") && !line.contains("openURL"))
        #expect(!line.contains("NavigationLink(") && !line.contains(" Link(") && !line.contains("(Link(") && !line.contains("{ Link(") && !line.contains("Link(destination"), "no standalone SwiftUI Link or NavigationLink in the system line")
        #expect(line.components(separatedBy: "ChatRowCopy.actionLink(message").count - 1 == 1, "the typed action reaches the row only through the one actionLink helper")
        #expect(line.components(separatedBy: "navigator.open(").count - 1 == 0, "the line itself never opens anything; the activation function owns the single navigator.open")
        #expect(line.contains("let rendered = loadedContext") && inbox.contains("    @ViewBuilder\n    private func directSystemLine(_ message: ChatMessage) -> some View {"))
        #expect(inbox.components(separatedBy: "navigator.open(link, isProvider: session.account?.isProvider ?? false)").count - 1 == 2, "activateUpdate and openDetails own one opener each")
        let activate = inbox.components(separatedBy: "    private func activateUpdate(_ id: String, expecting: AppLink, rendered: GroupContext?) {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(activate.contains("ChatRowCopy.tapLink(messageId: id, expecting: expecting, in: conversation.messages, threadKind: conversation.thread.kind, rendered: rendered, loaded: loadedContext, current: tapContext, readSucceeded: readSucceeded, coachSide: coachSide)"))
        #expect(activate.contains("tapContext.accepts(currentContext())") && activate.contains("navigator.open(link, isProvider: session.account?.isProvider ?? false)"))
        #expect(!activate.contains("session.api") && !activate.contains("Task {") && !activate.contains("openURL") && !activate.contains("NavigationLink(") && !activate.contains(" Link("))
        #expect(!inbox.contains("openURL"), "nothing in the Inbox screens opens a URL")
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2)
        #expect(inbox.contains("message.kind == \"text\" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) }"))
        let navigator = (try? String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Vamoverse/Navigator.swift"), encoding: .utf8)) ?? ""
        #expect(navigator.contains("case .money(let month): MoneyScreen(isProvider: account.isProvider, month: month, host: .money(month: month))"))
        let root = navigator.components(separatedBy: "private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(!root.contains(".money") && root.contains("default: nil"))
        #expect(navigator.contains("paths[selected, default: []].append(link)"))
    }

    @Test func aNullPathActionSurvivesAsAWriteCommandWithNoNavigationLink() throws {
        let message = try decode(row(update: #"{"kind":"payment_sent","title":"Payment","action":{"label":"Got it","path":null},"secondAction":{"label":"Remind","path":null},"bookingId":"bkg1"}"#))
        #expect(message.updateAction == UpdateAction(label: "Got it", path: nil))
        #expect(message.secondAction == UpdateAction(label: "Remind", path: nil))
        #expect(message.updateBookingId == "bkg1")
        #expect(ChatRowCopy.actionLink(message) == nil)
        #expect(ChatRowCopy.recapLink(message.secondAction!) == nil)
    }

    @Test func aCampInviteEventPathResolvesToThePublicEventPageWithItsOption() throws {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/events/ev1?option=op2")) == .event(id: "ev1", option: "op2", partner: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/events/ev1")) == .event(id: "ev1", option: nil, partner: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/events/ev1?tab=signups")) == nil)
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/crew")) == .invite)
    }

    @Test func updateShortLabelsMirrorTheServerLabelTable() throws {
        #expect(ChatRowCopy.updateShortLabel("booking_confirmed") == "lesson booked")
        #expect(ChatRowCopy.updateShortLabel("booking_moved") == "lesson moved")
        #expect(ChatRowCopy.updateShortLabel("lesson_moved") == "lesson moved")
        #expect(ChatRowCopy.updateShortLabel("invite") == "camp invite")
        #expect(ChatRowCopy.updateShortLabel("invite", bookingId: "bkg1") == "invite")
        #expect(ChatRowCopy.updateShortLabel("booking_cancelled") == "lesson cancelled")
        #expect(ChatRowCopy.updateShortLabel("payment_remind") == "payment reminder")
        #expect(ChatRowCopy.updateShortLabel("payment_sent") == "payment sent")
        #expect(ChatRowCopy.updateShortLabel("payment_received") == "payment received")
        #expect(ChatRowCopy.updateShortLabel("dispute") == "payment not received")
        #expect(ChatRowCopy.updateShortLabel("refund") == "refund sent")
        #expect(ChatRowCopy.updateShortLabel("waitlist") == "waitlist update")
        #expect(ChatRowCopy.updateShortLabel("court_changed") == "court changed")
        #expect(ChatRowCopy.updateShortLabel("camp_day_cancelled") == "camp day cancelled")
        #expect(ChatRowCopy.updateShortLabel("camp_day_plan") == "day plan posted")
        #expect(ChatRowCopy.updateShortLabel("nope") == nil)
        #expect(ChatRowCopy.updateShortLabel(nil) == nil)
    }

    @Test func movedAnswersSurviveForEveryViewerRole() throws {
        let update = #"{"kind":"booking_moved","title":"Lesson moved","action":{"label":"OK","path":null},"secondAction":{"label":"Can't make it","path":null},"bookingId":"bkg9"}"#
        for mine in [true, false] {
            let message = try decode(#"{"id":"m9","senderName":"","body":"Alex moved my lesson","createdAt":"2026-12-04T18:00:00Z","mine":\#(mine),"kind":"system","update":\#(update)}"#)
            #expect(message.updateKind == "booking_moved" && message.updateBookingId == "bkg9")
            #expect(message.updateAction == UpdateAction(label: "OK", path: nil))
            #expect(message.secondAction == UpdateAction(label: "Can't make it", path: nil))
            #expect(ChatRowCopy.actionLink(message) == nil)
        }
    }
}

struct AnsweredUpdateLineTests {
    @Test func receivedAndRefundLinesKeepTheirMoneyActions() throws {
        let received = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"r2","senderName":"","body":"Alex got your $90.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"payment_received","title":"Payment","action":{"label":"View payment","path":"/money"},"bookingId":"bkg_9","registrationId":null}}"#.utf8))
        #expect(ChatRowCopy.actionLink(received) == .moneyPayment(id: "bkg_9", refund: false))
        #expect(ChatRowCopy.actionLink(received, coachSide: false) == .moneyPayment(id: "bkg_9", refund: false))
        let refund = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"r3","senderName":"","body":"Alex sent Noah's refund back.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"refund","title":"Refund","action":{"label":"View refund","path":"/money"},"bookingId":"bkg_9","registrationId":null}}"#.utf8))
        #expect(ChatRowCopy.actionLink(refund) == .moneyPayment(id: "bkg_9", refund: true))
        let gone = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"r4","senderName":"","body":"The card is gone.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"pay_method_gone","title":"Payment","action":{"label":"View payment","path":"/money"},"bookingId":"bkg_9","registrationId":null}}"#.utf8))
        #expect(ChatRowCopy.actionLink(gone) == .moneyPayment(id: "bkg_9", refund: false))
    }

    @Test func aGroupAudienceMovedRowKeepsItsViewLessonAction() throws {
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"g7","senderName":"","body":"Alex moved Doubles Clinic","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"lesson_moved","title":"Lesson moved","action":{"label":"View lesson","path":"/s/ses9"},"secondAction":null,"bookingId":null}}"#.utf8))
        #expect(message.updateKind == "lesson_moved")
        #expect(message.updateAction == UpdateAction(label: "View lesson", path: "/s/ses9"))
        #expect(ChatRowCopy.actionLink(message, coachSide: false) == .session(id: "ses9"))
        #expect(GroupRowStyle.of(kind: message.kind) == .neutralLine)
    }

    @Test func aGroupMemberTapOpensTheLessonInsteadOfNoOp() throws {
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"g7","senderName":"","body":"Alex moved Doubles Clinic","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"lesson_moved","title":"Lesson moved","action":{"label":"View lesson","path":"/s/ses9"},"secondAction":null,"bookingId":null}}"#.utf8))
        let opening = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1)
        #expect(ChatRowCopy.tapLink(messageId: "g7", expecting: .session(id: "ses9"), in: [message], threadKind: "group", rendered: opening, loaded: opening, current: opening, readSucceeded: true) == .session(id: "ses9"))
    }

    @Test func anInvitedSideLessonInviteKeepsViewBookingAndTheDeclineMarker() throws {
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"i3","senderName":"","body":"Alex invited me to a private lesson","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"invite","title":"Invite","action":{"label":"View booking","path":"/sessions/ses9"},"secondAction":{"label":"Decline","path":null},"bookingId":"bkg1"}}"#.utf8))
        #expect(message.updateKind == "invite" && message.updateBookingId == "bkg1")
        #expect(message.updateAction == UpdateAction(label: "View booking", path: "/sessions/ses9"))
        #expect(message.secondAction == UpdateAction(label: "Decline", path: nil))
        #expect(ChatRowCopy.actionLink(message, coachSide: false) == .session(id: "ses9"))
        #expect(ChatRowCopy.actionLink(message, coachSide: true) == .manageSession(id: "ses9"))
    }

    @Test func paymentReminderCueFocusesMoneyOnTheBookingRef() throws {
        let reminder = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"r1","senderName":"","body":"You reminded Maya to pay.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"payment_remind","title":"Payment","action":{"label":"View payment","path":"/money"},"bookingId":"bkg_8e1b","registrationId":null,"paymentId":"prm_1"}}"#.utf8))
        #expect(reminder.updateBookingId == "bkg_8e1b" && reminder.paymentId == "prm_1")
        #expect(ChatRowCopy.actionLink(reminder) == .moneyPayment(id: "bkg_8e1b", refund: false))
        let plain = typed(kind: "payment_remind", label: "View payment", path: "/money")
        #expect(ChatRowCopy.actionLink(plain) == .money(month: nil))
        let focused = typed(kind: "payment_remind", label: "View payment", path: "/money?focus=bkg_8e1b")
        #expect(ChatRowCopy.actionLink(focused) == .money(month: nil))
    }

    @Test func eventDayCueRoutesByAudience() {
        let day = typed(kind: "camp_day_plan", label: "View day", path: "/events/ev1/days/day2")
        #expect(ChatRowCopy.actionLink(day, coachSide: true) == .eventAttendance(eventId: "ev1", dayId: "day2"))
        #expect(ChatRowCopy.actionLink(day, coachSide: false) == .event(id: "ev1", option: nil, partner: nil))
        let plan = typed(kind: "camp_day_plan", label: "Day plan", path: "/events/ev1/days/day2")
        #expect(ChatRowCopy.actionLink(plan, coachSide: false) == .event(id: "ev1", option: nil, partner: nil))
    }
}
