import Foundation

public enum ChatMessageTime {
    public static func calendar(_ zone: TimeZone = .current) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    public static func civilDay(_ date: Date, calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        func pad(_ value: Int, _ width: Int) -> String {
            let digits = String(value)
            return String(repeating: "0", count: max(0, width - digits.count)) + digits
        }
        return "\(pad(parts.year ?? 0, 4))-\(pad(parts.month ?? 0, 2))-\(pad(parts.day ?? 0, 2))"
    }

    private static func formatter(_ format: String, calendar: Calendar) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter
    }

    public static func text(_ date: Date, now: Date, calendar: Calendar) -> String {
        let time = formatter("h:mm a", calendar: calendar).string(from: date)
        guard civilDay(date, calendar: calendar) != civilDay(now, calendar: calendar) else { return time }
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        let day = formatter(sameYear ? "MMM d" : "MMM d, yyyy", calendar: calendar).string(from: date)
        return "\(day), \(time)"
    }
}

public struct UpdateAction: Sendable, Equatable, Decodable {
    public let label: String
    public let path: String?

    private enum CodingKeys: String, CodingKey { case label, path }

    init(label: String, path: String?) { self.label = label; self.path = path }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let label = try c.decodeIfPresent(String.self, forKey: .label),
              !label.isEmpty, label == label.trimmingCharacters(in: .whitespacesAndNewlines) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "update action needs an exact label"))
        }
        if let path = try c.decodeIfPresent(String.self, forKey: .path) {
            guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains(where: \.isWhitespace) else {
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "update action needs a root-relative path"))
            }
            self.label = label
            self.path = path
        } else {
            self.label = label
            self.path = nil
        }
    }

    public static func make(kind: String?, title: String?, label: String?, path: String?) -> UpdateAction? {
        func filled(_ text: String?) -> Bool { !(text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) }
        func exact(_ text: String?) -> String? {
            guard let text, !text.isEmpty, text == text.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
            return text
        }
        guard filled(kind), filled(title), let label = exact(label) else { return nil }
        if let path {
            guard let exactPath = exact(path), exactPath.hasPrefix("/"), !exactPath.hasPrefix("//"), !exactPath.contains(where: \.isWhitespace) else { return nil }
            return UpdateAction(label: label, path: exactPath)
        }
        return UpdateAction(label: label, path: nil)
    }
}

public struct PersonSpan: Decodable, Sendable, Equatable {
    public let userId: String
    public let start: Int
    public let length: Int
    public let name: String

    public init(userId: String, start: Int, length: Int, name: String) {
        self.userId = userId; self.start = start; self.length = length; self.name = name
    }

    private enum Keys: String, CodingKey { case userId, start, length, name }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = (try? c.decodeIfPresent(String.self, forKey: .userId)) ?? ""
        start = (try? c.decodeIfPresent(Int.self, forKey: .start)) ?? -1
        length = (try? c.decodeIfPresent(Int.self, forKey: .length)) ?? 0
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
    }

    var isUsable: Bool { !userId.isEmpty && start >= 0 && length > 0 && !name.isEmpty }
}

public enum ViewerName {
    public static func text(_ body: String, spans: [PersonSpan], viewerId: String?) -> String {
        guard let viewerId, !viewerId.isEmpty else { return body }
        let units = body.utf16
        func slice(_ from: Int, _ to: Int) -> String {
            let lo = units.index(units.startIndex, offsetBy: from, limitedBy: units.endIndex) ?? units.endIndex
            let hi = units.index(units.startIndex, offsetBy: to, limitedBy: units.endIndex) ?? units.endIndex
            return String(decoding: units[lo..<hi], as: Unicode.UTF16.self)
        }
        struct Cut { let start: Int; let end: Int; let word: String; let sayFix: Bool }
        var cuts: [Cut] = []
        for span in spans where span.isUsable && span.userId == viewerId {
            guard span.start + span.length <= units.count else { continue }
            let lo = units.index(units.startIndex, offsetBy: span.start)
            let hi = units.index(lo, offsetBy: span.length)
            guard let from = String.Index(lo, within: body), let to = String.Index(hi, within: body),
                  String(body[from..<to]) == span.name else { continue }
            var end = span.start + span.length
            var possessive = false
            let tail2 = slice(end, end + 2)
            if tail2 == "'s" || tail2 == "\u{2019}s" { end += 2; possessive = true }
            let before = span.start >= 2 ? slice(span.start - 2, span.start) : ""
            let atStart = span.start == 0 || before == ". " || before == "? " || before == "! "
            let word = possessive ? (atStart ? "Your" : "your") : (atStart ? "You" : "you")
            var sayFix = false
            if !possessive && atStart && slice(end, end + 5) == " says" { sayFix = true }
            cuts.append(Cut(start: span.start, end: end, word: word, sayFix: sayFix))
        }
        cuts.sort { $0.start < $1.start }
        var out = ""
        var cursor = 0
        for cut in cuts {
            guard cut.start >= cursor else { continue }
            out += slice(cursor, cut.start)
            out += cut.word
            cursor = cut.end
            if cut.sayFix { out += " say"; cursor += 5 }
        }
        out += slice(cursor, units.count)
        return out
    }
}

public struct UpdateRun: Sendable, Equatable, Identifiable {
    public let key: String
    public let day: String
    public let messages: [ChatMessage]
    public var id: String { key }
}

public enum ChatRow: Sendable, Equatable, Identifiable {
    case message(ChatMessage)
    case run(UpdateRun)

    public var id: String {
        switch self {
        case .message(let message): message.id
        case .run(let run): "run:\(run.key)"
        }
    }
}

public enum UpdateRuns {
    public struct Cut: Sendable, Equatable {
        public let older: Bool
        public let newer: Bool
        public init(older: Bool, newer: Bool) { self.older = older; self.newer = newer }
    }

    public static let windowRows = 200

    public static func isTypedUpdate(_ message: ChatMessage) -> Bool {
        func filled(_ text: String?) -> Bool { !(text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) }
        return message.kind == "system" && filled(message.updateKind) && filled(message.updateTitle)
    }

    public static func group(_ list: [ChatMessage], calendar: Calendar, cut: Cut) -> [ChatRow] {
        var seen = Set<String>()
        let items = list.filter { seen.insert($0.id).inserted }
        var out: [ChatRow] = []
        var index = 0
        func collapsible(_ message: ChatMessage) -> Bool {
            isTypedUpdate(message) && message.updateKind != ChatRowCopy.inviteKind
                && message.updateKind != ChatRowCopy.changeRequestKind && message.updateKind != ChatRowCopy.changeAnswerKind
                && message.moveCard == nil && message.inviteCard == nil && message.joinCard == nil
                && message.lessonRequestCard == nil && message.cohostInvite == nil
        }
        while index < items.count {
            let first = items[index]
            guard collapsible(first) else {
                out.append(.message(first))
                index += 1
                continue
            }
            let day = ChatMessageTime.civilDay(first.createdAt, calendar: calendar)
            var end = index + 1
            while end < items.count, collapsible(items[end]), ChatMessageTime.civilDay(items[end].createdAt, calendar: calendar) == day { end += 1 }
            let run = Array(items[index..<end])
            let cutOlder = index == 0 && cut.older
            let cutNewer = end == items.count && cut.newer
            if run.count < 2 || cutOlder || cutNewer {
                out.append(contentsOf: run.map(ChatRow.message))
            } else {
                out.append(.run(UpdateRun(key: "\(run[0].id):\(day)", day: day, messages: run)))
            }
            index = end
        }
        return out
    }

    public static func label(count: Int) -> String {
        "\(count) update\(count == 1 ? "" : "s")"
    }

    public static func firstOfDay(_ rows: [ChatRow]) -> Set<String> {
        var seen = Set<String>()
        var out = Set<String>()
        for row in rows {
            switch row {
            case .message(let message):
                let day = ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar())
                if seen.insert(day).inserted { out.insert(message.id) }
            case .run(let run):
                if seen.insert(run.day).inserted, let first = run.messages.first { out.insert(first.id) }
            }
        }
        return out
    }


    public static func displayYmd(_ text: String, now: Date, calendar: Calendar) -> String? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ")
        guard words.count == 2 else { return nil }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard let month = months.firstIndex(of: String(words[0])) else { return nil }
        guard let day = Int(words[1]), (1...31).contains(day) else { return nil }
        let today = calendar.dateComponents([.year, .month, .day], from: now)
        guard let year = today.year, let thisMonth = today.month, let thisDay = today.day else { return nil }
        let past = (month + 1, day) <= (thisMonth, thisDay)
        let ymd = String(format: "%04d-%02d-%02d", past ? year : year - 1, month + 1, day)
        return ymd
    }

    public static func displayDate(_ text: String, now: Date, calendar: Calendar) -> String {
        guard let ymd = displayYmd(text, now: now, calendar: calendar) else { return text }
        return chipLabel(day: ymd, calendar: calendar)
    }

    public static func chipLabel(day: String, calendar: Calendar, today: String? = nil) -> String {
        if let today, day == today { return "Today" }
        if let today, day == shiftedYmd(today, by: -1, calendar: calendar) { return "Yesterday" }
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, (1...12).contains(parts[1]) else { return day }
        var comps = DateComponents()
        comps.year = parts[0]; comps.month = parts[1]; comps.day = parts[2]
        guard let date = calendar.date(from: comps) else { return day }
        let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let base = "\(weekdays[(calendar.component(.weekday, from: date) + 6) % 7]), \(months[parts[1] - 1]) \(parts[2])"
        guard let today, day.prefix(4) != today.prefix(4) else { return base }
        return "\(base), \(parts[0])"
    }

    private static func shiftedYmd(_ ymd: String, by days: Int, calendar: Calendar) -> String? {
        let parts = ymd.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var comps = DateComponents()
        comps.year = parts[0]; comps.month = parts[1]; comps.day = parts[2]
        guard let date = calendar.date(from: comps),
              let shifted = calendar.date(byAdding: .day, value: days, to: date) else { return nil }
        let c = calendar.dateComponents([.year, .month, .day], from: shifted)
        guard let y = c.year, let m = c.month, let d = c.day else { return nil }
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    public static func summary(_ titles: [String]) -> String {
        let shown = titles.prefix(3).joined(separator: ", ")
        return titles.count > 3 ? "\(shown) +\(titles.count - 3)" : shown
    }
}

public enum ChatRowCopy {
    public static let me = "Me"

    public static let paymentRemindKind = "payment_remind"
    public static let bookingMovedKind = "booking_moved"
    public static let dayPlanKind = "camp_day_plan"
    public static let dayPlanLabel = "Day plan"
    public static let paymentSentKind = "payment_sent"
    public static let paymentReceivedKind = "payment_received"
    public static let inviteKind = "invite"
    public static let changeRequestKind = "change_request"
    public static let changeAnswerKind = "change_answer"

    public static func firstInviteIds(messages: [ChatMessage]) -> Set<String> {
        var seen = Set<String>()
        var out = Set<String>()
        for message in messages where message.updateKind == inviteKind {
            let key = message.updateBookingId.map { "booking:\($0)" } ?? "message:\(message.id)"
            guard !seen.contains(key) else { continue }
            seen.insert(key)
            out.insert(message.id)
        }
        return out
    }

    public static func firstMoveIds(messages: [ChatMessage]) -> Set<String> {
        var seen = Set<String>()
        var out = Set<String>()
        for message in messages {
            guard let card = message.moveCard else { continue }
            guard !seen.contains(card.changeId) else { continue }
            seen.insert(card.changeId)
            out.insert(message.id)
        }
        return out
    }
    public static let viewPaymentLabel = "View payment"
    public static let viewPaymentPath = "/money"
    public static let viewRefundLabel = "View refund"
    public static let viewBookingLabel = "View booking"
    public static let viewBookingPathPrefix = "/sessions/"
    public static let viewLessonPathPrefix = "/s/"
    public static let viewInvitePath = "/crew"

    public static func updateShortLabel(_ kind: String?, bookingId: String? = nil) -> String? {
        switch kind {
        case "booking_confirmed": return "lesson booked"
        case "booking_moved", "lesson_moved": return "lesson moved"
        case "invite": return bookingId != nil ? "invite" : "camp invite"
        case "booking_cancelled", "lesson_cancelled": return "lesson cancelled"
        case "payment_remind": return "payment reminder"
        case "payment_sent": return "payment sent"
        case "payment_received": return "payment received"
        case "dispute": return "payment not received"
        case "refund": return "refund sent"
        case "waitlist": return "waitlist update"
        case "court_changed": return "court changed"
        case "camp_day_cancelled": return "camp day cancelled"
        case "camp_day_plan": return "day plan posted"
        case "change_request": return "change request"
        case "change_answer": return "change answer"
        default: return nil
        }
    }

    public static func actionLink(_ message: ChatMessage, coachSide: Bool = true) -> AppLink? {
        if UpdateRuns.isTypedUpdate(message), message.updateKind == paymentRemindKind, let action = message.updateAction,
              action.label == viewPaymentLabel, isViewPaymentPath(action.path) { return moneyLink(focus: focusRef(message), refund: false) }
        if let action = message.updateAction { return recapLink(action, coachSide: coachSide, focus: focusRef(message)) }
        return nil
    }

    public static func dayPlanLink(_ message: ChatMessage) -> AppLink? {
        guard UpdateRuns.isTypedUpdate(message), message.updateKind == dayPlanKind, let action = message.updateAction,
              action.label == dayPlanLabel, let path = action.path else { return nil }
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count >= 2, parts[0] == "events", !parts[1].isEmpty else { return nil }
        if parts.count >= 4, parts[2] == "days", !parts[3].isEmpty { return .eventDay(eventId: parts[1], dayId: parts[3]) }
        return .event(id: parts[1], option: nil, partner: nil)
    }

    public static func isViewPaymentPath(_ path: String?) -> Bool {
        guard let path else { return false }
        if path == viewPaymentPath { return true }
        guard path.hasPrefix(viewPaymentPath + "?") else { return false }
        let query = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).last.map(String.init) ?? ""
        return query.split(separator: "&").contains { $0.hasPrefix("focus=") && $0.count > "focus=".count }
    }

    public static func moneyLink(focus: String?, refund: Bool) -> AppLink {
        if let focus, !focus.isEmpty { return .moneyPayment(id: focus, refund: refund) }
        return .money(month: nil)
    }

    public static func focusRef(bookingId: String?, registrationId: String?) -> String? {
        let ref = (bookingId ?? registrationId) ?? ""
        return ref.isEmpty ? nil : ref
    }

    public static func focusRef(_ message: ChatMessage) -> String? { focusRef(bookingId: message.updateBookingId, registrationId: message.updateRegistrationId) }

    public static func focusRef(_ row: ThreadEventRecap) -> String? { focusRef(bookingId: row.bookingId, registrationId: row.registrationId) }

    public static func recapLink(_ action: UpdateAction, coachSide: Bool = true, focus: String? = nil) -> AppLink? {
        guard let path = action.path else { return nil }
        if isViewPaymentPath(path) { return moneyLink(focus: focus, refund: action.label == viewRefundLabel) }
        if path == viewInvitePath { return .invite }
        if action.label == viewBookingLabel, path.hasPrefix(viewBookingPathPrefix) {
            let id = String(path.dropFirst(viewBookingPathPrefix.count))
            guard !id.isEmpty, !id.contains("/"), !id.contains(where: \.isWhitespace) else { return nil }
            return coachSide ? .manageSession(id: id) : .session(id: id)
        }
        if path.hasPrefix(viewLessonPathPrefix) {
            let id = String(path.dropFirst(viewLessonPathPrefix.count))
            guard !id.isEmpty, !id.contains("/"), !id.contains(where: \.isWhitespace) else { return nil }
            return .session(id: id)
        }
        return eventLink(path: path, coachSide: coachSide)
    }

    public static func eventLink(path: String, coachSide: Bool = true) -> AppLink? {
        let core = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        guard core.count <= 2, let clean = core.first, !clean.isEmpty else { return nil }
        let query = core.count == 2 ? core[1] : ""
        let items = query.split(separator: "&").map(String.init)
        if items.contains(where: { $0 == "tab" || $0.hasPrefix("tab=") }) { return nil }
        let option = items.first(where: { $0.hasPrefix("option=") }).map { String($0.dropFirst("option=".count)) }
            .flatMap { $0.isEmpty || $0.contains("/") || $0.contains(where: \.isWhitespace) ? nil : $0 }
        let parts = clean.split(separator: "/").map(String.init)
        if parts.count == 2, parts[0] == "r", !parts[1].isEmpty {
            let day = items.first(where: { $0.hasPrefix("day=") }).map { String($0.dropFirst("day=".count)) }
            return .registration(id: parts[1], token: nil, day: day.flatMap { $0.isEmpty ? nil : $0 })
        }
        if parts.count == 4, parts[0] == "events", parts[2] == "days", !parts[1].isEmpty, !parts[3].isEmpty, core.count == 1 {
            if coachSide { return .eventAttendance(eventId: parts[1], dayId: parts[3]) }
            return .event(id: parts[1], option: nil, partner: nil)
        }
        guard parts.count == 2, parts[0] == "events", !parts[1].isEmpty else { return nil }
        return .event(id: parts[1], option: option, partner: nil)
    }

    public static func tapLink(messageId: String, expecting: AppLink, in messages: [ChatMessage], threadKind: String, rendered: GroupContext?, loaded: GroupContext?, current: GroupContext, readSucceeded: Bool, coachSide: Bool = true) -> AppLink? {
        guard readSucceeded, ChatList.oneToOneKinds.contains(threadKind) || ChatList.isGroup(threadKind), let rendered, rendered.accepts(current), ChatRead.visible(loaded: loaded, current: current),
              let message = messages.first(where: { $0.id == messageId }) else { return nil }
        let links = [actionLink(message, coachSide: coachSide), message.secondAction.flatMap { recapLink($0, coachSide: coachSide, focus: focusRef(message)) }].compactMap { $0 }
        guard links.contains(expecting) else { return nil }
        return expecting
    }

    public static func author(_ message: ChatMessage) -> String? {
        message.mine ? nil : message.senderName.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public enum EventDetailsLink {
    public static func sessionId(for thread: Conversation.Thread, coachSide: Bool) -> String? {
        guard coachSide, thread.kind != ChatList.adultGroupKind, ChatList.isGroup(thread.kind),
              let own = thread.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !own.isEmpty,
              let id = thread.nextOccurrenceSessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
        return id
    }

    public static func showsList(thread: Conversation.Thread, listedSessionId: String?, coachSide: Bool) -> Bool {
        guard coachSide, thread.kind == "offering" else { return false }
        let own = thread.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let listed = listedSessionId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return own.isEmpty && listed.isEmpty
    }
}

extension ChatProfileTap {
    public static func ownFace(_ message: ChatMessage, threadKind: String) -> Face {
        guard ChatList.oneToOneKinds.contains(threadKind), message.mine, message.kind == "text" else { return .none }
        let name = message.senderName.trimmingCharacters(in: .whitespacesAndNewlines)
        let shown = name.isEmpty ? ChatRowCopy.me : name
        guard message.senderShownAs == .real, let url = message.senderPhotoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .generated(name: shown)
        }
        return .photo(name: shown, url: url)
    }
}

extension ChatPeerHeader {
    public static func settingsFace(_ thread: Conversation.Thread) -> Face {
        guard ChatList.oneToOneKinds.contains(thread.kind), let peer = thread.peer else { return .none }
        let name = peer.label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return .none }
        guard peer.shownAs == .real, let url = peer.photoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .generated(name: name) }
        return .photo(name: name, url: url)
    }
}
